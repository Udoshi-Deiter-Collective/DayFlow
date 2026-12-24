import {
  type FormEvent,
  type JSX,
  type ReactNode,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import { RelayApiError } from '../api/relayClient';
import {
  checkEntry,
  endOfSetup,
  groupKey,
  NO_ANSWER,
  type OpenAuthenticatorSetup,
  qrCode,
  RECOVERY_FILE_NAME,
  recoveryFile,
  refusal,
  type SetupEnd,
} from './authenticatorCodes';
import './authenticator-setup.css';

export { closingTime } from './authenticatorCodes';

/** The panel title. It takes focus when the control that had it is gone, and never from a field. */
function PanelTitle({ children }: { readonly children: ReactNode }): JSX.Element {
  const title = useRef<HTMLHeadingElement | null>(null);
  useEffect(() => {
    const current = document.activeElement;
    if (!current || current === document.body || current instanceof HTMLDialogElement) {
      title.current?.focus();
    }
  }, []);
  return (
    <h4 ref={title} tabIndex={-1}>
      {children}
    </h4>
  );
}

export interface AuthenticatorSetupProps {
  readonly setup: OpenAuthenticatorSetup;
  /** Send the code. Rejects when the relay refuses it. */
  readonly onConfirm: (code: string) => Promise<void>;
  readonly onCancel: () => void;
  readonly onEnd: (end: SetupEnd) => void;
}

/** Three steps to an authenticator app. Render it with the setup as `key`: each one starts empty. */
export function AuthenticatorSetup({
  setup,
  onConfirm,
  onCancel,
  onEnd,
}: AuthenticatorSetupProps): JSX.Element {
  const { closesAt, otpauthUri, recoveryCodes, replacesCurrent = false, secret } = setup;
  const id = useId();
  const field = useRef<HTMLInputElement | null>(null);
  const busy = useRef(false);
  const unanswered = useRef(false);
  const [waiting, setWaiting] = useState(false);
  const [entry, setEntry] = useState('');
  const [error, setError] = useState('');
  const [copied, setCopied] = useState({ key: '', codes: '' });
  const qr = useMemo(() => qrCode(otpauthUri), [otpauthUri]);

  const end = useRef(onEnd);
  end.current = onEnd;
  useEffect(() => {
    // While a code is on its way, its answer decides.
    const timer = window.setTimeout(
      () => {
        if (!busy.current) end.current(unanswered.current ? 'unknown' : 'gone');
      },
      Math.max(0, closesAt - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [closesAt]);

  const showError = (message: string): void => {
    setError(message);
    field.current?.focus();
    field.current?.select();
  };

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (busy.current) return;
    const checked = checkEntry(entry, setup);
    if ('problem' in checked) {
      showError(checked.problem);
      return;
    }
    busy.current = true;
    setWaiting(true);
    setError('');
    try {
      await onConfirm(checked.code);
    } catch (err) {
      if (!(err instanceof RelayApiError) || err.status === 0 || err.status >= 500) {
        unanswered.current = true;
        showError(NO_ANSWER);
      } else if (err.code === 'TOTP_NOT_ENROLLED') {
        onEnd(unanswered.current ? 'unknown' : 'gone');
      } else if (err.code === 'TOTP_CHANGED') {
        onEnd('changed');
      } else {
        showError(refusal(err.code, err.message));
      }
    } finally {
      busy.current = false;
      setWaiting(false);
    }
  };

  const copy = async (what: 'key' | 'codes', text: string): Promise<void> => {
    let result = what === 'key' ? 'Setup key copied.' : 'Recovery codes copied.';
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      result = 'Copying did not work. Select the text and copy it yourself.';
    }
    setCopied({ key: '', codes: '', [what]: result });
  };

  const download = (): void => {
    const url = URL.createObjectURL(
      new Blob([recoveryFile(recoveryCodes)], { type: 'text/plain' }),
    );
    const link = document.createElement('a');
    link.href = url;
    link.download = RECOVERY_FILE_NAME;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const closes = new Date(closesAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

  return (
    <div className="df-setup">
      <PanelTitle>
        {replacesCurrent ? 'Set up your new authenticator app' : 'Set up your authenticator app'}
      </PanelTitle>
      <p>
        An authenticator app on your phone shows a 6-digit code for DayFlow, and a new one every 30
        seconds. With it you can show that it is you.
      </p>
      <p>
        {replacesCurrent
          ? 'Nothing changes until you finish step 3. Until then, your current app and its recovery codes keep working.'
          : 'Nothing changes until you finish step 3.'}{' '}
        This setup stays open until {closes}.
      </p>
      <ol>
        <li>
          <h5>Scan this code with the app</h5>
          <p>
            Open the app, choose to add an account, and point the camera at the code. Any
            authenticator app works, for example Google Authenticator, Microsoft Authenticator,
            1Password or Passwords on an iPhone.
          </p>
          <div className="df-setup__phone">
            <p>Is the app on this phone? Then you do not have to scan.</p>
            <a className="df-auth-btn df-auth-btn--soft" href={otpauthUri}>
              Open my authenticator app
            </a>
          </div>
          <svg
            className="df-setup__qr"
            viewBox={`0 0 ${qr.size} ${qr.size}`}
            role="img"
            aria-label="QR code that adds DayFlow to an authenticator app. The setup key below does the same."
          >
            <path d={qr.path} />
          </svg>
          <details>
            <summary>Can’t scan it?</summary>
            <p>
              In the app, choose to enter a setup key. Type or paste this key and choose
              “time-based”. The account name can be anything, for example DayFlow.
            </p>
            <code className="df-setup__key">{groupKey(secret)}</code>
            <button
              type="button"
              className="df-auth-btn df-auth-btn--soft"
              onClick={() => void copy('key', secret)}
            >
              Copy setup key
            </button>
            <p role="status">{copied.key}</p>
          </details>
        </li>
        <li>
          <h5>Save your recovery codes</h5>
          <p>
            If you lose your phone, use one of these codes instead of a code from the app. Each one
            works once. Keep them in a password manager or on paper, not only on that phone.
            {replacesCurrent ? ' They replace your old recovery codes when you finish step 3.' : ''}
          </p>
          <ul className="df-setup__codes" aria-label="Recovery codes">
            {recoveryCodes.map((code) => (
              <li key={code}>
                <code>{code}</code>
              </li>
            ))}
          </ul>
          <div className="df-auth-inline-row">
            <button
              type="button"
              className="df-auth-btn df-auth-btn--soft"
              onClick={() => void copy('codes', recoveryCodes.join('\n'))}
            >
              Copy codes
            </button>
            <button type="button" className="df-auth-btn df-auth-btn--soft" onClick={download}>
              Download as text file
            </button>
          </div>
          <p role="status">{copied.codes}</p>
        </li>
        <li>
          <h5>Type the code that the app shows now</h5>
          <form className="df-setup__form" noValidate onSubmit={(e) => void submit(e)}>
            <label htmlFor={`${id}-code`}>6-digit code from the app</label>
            <input
              ref={field}
              id={`${id}-code`}
              className="df-auth-input"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              spellCheck={false}
              aria-invalid={error !== '' || undefined}
              aria-describedby={`${id}-hint${error ? ` ${id}-error` : ''}`}
              value={entry}
              onChange={(e) => setEntry(e.target.value)}
            />
            <p id={`${id}-hint`}>
              Look for DayFlow in the app. The code changes every 30 seconds, so type the one you
              see now.
            </p>
            <p id={`${id}-error`} className="df-setup__error" role="alert">
              {error}
            </p>
            <div className="df-auth-inline-row">
              {/* Not `disabled` while waiting: that would drop keyboard focus out of the dialog. */}
              <button
                type="submit"
                className="df-auth-btn df-auth-btn--primary"
                aria-disabled={waiting || undefined}
              >
                {waiting
                  ? 'Please wait…'
                  : replacesCurrent
                    ? 'Use the new app'
                    : 'Turn on authenticator'}
              </button>
              <button type="button" className="df-auth-btn df-auth-btn--soft" onClick={onCancel}>
                Cancel setup
              </button>
            </div>
          </form>
        </li>
      </ol>
    </div>
  );
}

export interface EndedAuthenticatorSetupProps {
  readonly end: SetupEnd;
  readonly replacesCurrent: boolean;
  readonly onRestart: () => void;
  readonly onClose: () => void;
}

/** Stands where the setup was, without its secret, and offers a new one. */
export function EndedAuthenticatorSetup({
  end,
  replacesCurrent,
  onRestart,
  onClose,
}: EndedAuthenticatorSetupProps): JSX.Element {
  const { title, text } = endOfSetup(end, replacesCurrent);
  return (
    <div className="df-setup">
      <PanelTitle>{title}</PanelTitle>
      <p role="alert">{text}</p>
      <div className="df-auth-inline-row">
        <button type="button" className="df-auth-btn df-auth-btn--primary" onClick={onRestart}>
          Start again
        </button>
        <button type="button" className="df-auth-btn df-auth-btn--soft" onClick={onClose}>
          Close
        </button>
      </div>
    </div>
  );
}
