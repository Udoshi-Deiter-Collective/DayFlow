import {
  type FormEvent,
  type JSX,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import {
  authApi,
  runBrowserPasskeyCheck,
  type StepUpCheck,
  type StepUpMethod,
  type StepUpPurpose,
  supportsPasskeys,
} from '../api/authApi';
import { RelayApiError } from '../api/relayClient';
import { Dialog } from '../ui/Dialog';
import './auth.css';

const ACTIONS: Readonly<Record<StepUpPurpose, string>> = {
  'passkey.add': 'add a passkey',
  'passkey.remove': 'remove a passkey',
  'totp.enroll': 'set up an authenticator app',
};

const METHODS: Readonly<
  Record<StepUpMethod, { readonly name: string; readonly field: string; readonly hint: string }>
> = {
  passkey: {
    name: 'Passkey',
    field: '',
    hint: 'Your browser asks for the passkey on this device, your phone or a security key.',
  },
  totp: {
    name: 'Authenticator app',
    field: 'Code from your authenticator app',
    hint: 'The app shows a new 6-digit code every 30 seconds.',
  },
  recovery_code: {
    name: 'Recovery code',
    field: 'Recovery code',
    hint: 'You saved these when you set up your authenticator app. Each one works once.',
  },
  email: {
    name: 'Code by email',
    field: 'Code from the email',
    hint: 'It can take a minute to arrive. The code works for 10 minutes.',
  },
};

const messageOf = (err: unknown): string =>
  err instanceof Error && err.message
    ? err.message
    : 'That did not work. Check your connection and try again.';

export interface StepUpDialogProps {
  readonly purpose: StepUpPurpose;
  readonly onProof: (proof: string) => void;
  readonly onCancel: () => void;
}

/** Asks the person at the screen to show that the account is theirs, and hands on the proof. */
export function StepUpDialog({ purpose, onProof, onCancel }: StepUpDialogProps): JSX.Element {
  const [check, setCheck] = useState<StepUpCheck | null>(null);
  const [method, setMethod] = useState<StepUpMethod | null>(null);
  const [code, setCode] = useState('');
  const [codeSent, setCodeSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const abort = useRef<AbortController | null>(null);
  const field = useRef<HTMLInputElement | null>(null);
  const form = useRef<HTMLFormElement | null>(null);
  const id = useId();

  const open = useCallback(async (): Promise<void> => {
    setBusy(true);
    try {
      const next = await authApi.openStepUp(purpose);
      const methods = next.methods.filter((m) => m !== 'passkey' || supportsPasskeys());
      setCheck({ ...next, methods });
      setMethod((current) =>
        current !== null && methods.includes(current) ? current : (methods[0] ?? null),
      );
      setCodeSent(false);
    } catch (err) {
      setCheck(null);
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }, [purpose]);

  useEffect(() => {
    void open();
    return () => abort.current?.abort();
  }, [open]);

  // The dialog opens before its content is there, so focus moves to the first control afterwards.
  const loaded = check !== null;
  useEffect(() => {
    if (loaded) form.current?.querySelector<HTMLElement>('input, button')?.focus();
  }, [loaded]);

  // After the first code the field appears with the next render, so it takes focus here.
  useEffect(() => {
    if (codeSent) field.current?.focus();
  }, [codeSent]);

  const run = async (work: () => Promise<void>): Promise<void> => {
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (err) {
      setError(messageOf(err));
      if (err instanceof RelayApiError && err.code === 'STEP_UP_EXPIRED') {
        setCode('');
        await open();
      }
      field.current?.focus();
    } finally {
      setBusy(false);
    }
  };

  const sendEmail = (): Promise<void> =>
    run(async () => {
      if (!check) return;
      try {
        await authApi.sendStepUpEmail(check.checkId);
      } catch (err) {
        // The relay reports a failure also when its mail server was only slow, and without any answer
        // nobody knows. The email may be on its way in both cases, so the field has to be there.
        if (err instanceof RelayApiError && err.code !== 'STEP_UP_EMAIL_FAILED') throw err;
        setError(
          'DayFlow could not confirm that the email was sent. It may still arrive. Enter the code here, or send a new one. Every code we send you works.',
        );
      }
      setCode('');
      setCodeSent(true);
      field.current?.focus();
    });

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (!check || method === null || busy) return;
    if (method === 'email' && !codeSent) {
      void sendEmail();
      return;
    }
    if (method !== 'passkey' && code.trim().length < 6) {
      setError('Enter the whole code.');
      field.current?.focus();
      return;
    }
    void run(async () => {
      if (method === 'passkey') {
        abort.current?.abort();
        abort.current = new AbortController();
        onProof(await runBrowserPasskeyCheck(authApi, check.checkId, abort.current.signal));
      } else {
        onProof((await authApi.verifyStepUp(check.checkId, { method, code: code.trim() })).proof);
      }
    });
  };

  const choose = (next: StepUpMethod): void => {
    abort.current?.abort();
    setMethod(next);
    setCode('');
    setError('');
  };

  let content: ReactNode;
  if (!check) {
    content = busy ? (
      <p className="df-auth-copy" role="status">
        Loading…
      </p>
    ) : (
      <button
        type="button"
        className="df-auth-btn df-auth-btn--primary"
        onClick={() => {
          setError('');
          void open();
        }}
      >
        Try again
      </button>
    );
  } else if (method === null) {
    content = (
      <p className="df-auth-copy">
        DayFlow cannot check here that it is you, so this change is not possible for now. Ask the
        person who runs this DayFlow server to turn on sign-in by email, or use a browser that has
        your passkey. DayFlow cannot skip this check.
      </p>
    );
  } else {
    const needsCode = method !== 'passkey' && (method !== 'email' || codeSent);
    const action =
      method === 'passkey' ? 'Use passkey' : needsCode ? 'Confirm' : 'Send code by email';
    content = (
      <form ref={form} className="df-auth-stack" noValidate onSubmit={submit}>
        {check.methods.length > 1 ? (
          <fieldset className="df-stepup-methods">
            <legend>How do you want to confirm?</legend>
            {check.methods.map((m) => (
              <label key={m}>
                <input
                  type="radio"
                  name={`${id}-method`}
                  checked={m === method}
                  disabled={busy && method !== 'passkey'}
                  onChange={() => choose(m)}
                />
                {METHODS[m].name}
              </label>
            ))}
          </fieldset>
        ) : null}
        {method === 'email' ? (
          <p className="df-auth-copy" role="status">
            {codeSent ? 'We sent a code to ' : 'We send a code to '}
            <strong className="df-stepup-email">{check.email}</strong>.
          </p>
        ) : null}
        {needsCode ? (
          <div className="df-auth-field">
            <label className="df-auth-label" htmlFor={`${id}-code`}>
              {METHODS[method].field}
            </label>
            <input
              ref={field}
              id={`${id}-code`}
              className="df-auth-input"
              type="text"
              inputMode={method === 'recovery_code' ? 'text' : 'numeric'}
              autoComplete={method === 'recovery_code' ? 'off' : 'one-time-code'}
              autoCapitalize="characters"
              spellCheck={false}
              maxLength={24}
              aria-invalid={error !== '' || undefined}
              aria-describedby={`${id}-hint${error ? ` ${id}-error` : ''}`}
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
          </div>
        ) : null}
        {needsCode || method === 'passkey' ? (
          <p id={`${id}-hint`} className="df-auth-muted">
            {METHODS[method].hint}
          </p>
        ) : null}
        <div className="df-auth-inline-row">
          {/* Not `disabled` while busy: that would drop keyboard focus out of the dialog. */}
          <button
            type="submit"
            className="df-auth-btn df-auth-btn--primary"
            aria-disabled={busy || undefined}
          >
            {busy ? 'Please wait…' : action}
          </button>
          {method === 'email' && codeSent ? (
            <button
              type="button"
              className="df-auth-btn df-auth-btn--soft"
              onClick={() => {
                if (!busy) void sendEmail();
              }}
            >
              Send a new code
            </button>
          ) : null}
        </div>
        <details className="df-stepup-help">
          <summary>None of these work for me</summary>
          <p className="df-auth-muted">
            Ask the person who runs this DayFlow server for help. DayFlow cannot skip this check,
            because then someone else could too.
          </p>
        </details>
      </form>
    );
  }

  return (
    <Dialog
      open
      onClose={onCancel}
      title="Confirm it is you"
      description={`Before you ${ACTIONS[purpose]}, DayFlow checks that this is your account.`}
      className="df-stepup-dialog"
    >
      <div className="df-auth-stack">
        {error ? (
          <p id={`${id}-error`} className="df-auth-err" role="alert">
            {error}
          </p>
        ) : null}
        {content}
        <div className="df-auth-dialog-foot">
          <button type="button" className="df-auth-btn df-auth-btn--soft" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </div>
    </Dialog>
  );
}

interface OpenRequest {
  readonly purpose: StepUpPurpose;
  readonly settle: (proof: string | null) => void;
}

export interface StepUp {
  /**
   * Run a protected action. If the relay wants a fresh identity check first, ask for it and run the
   * action again with the proof. Resolves to false when the person cancels the check.
   */
  readonly guard: (
    purpose: StepUpPurpose,
    action: (stepUpProof?: string) => Promise<void>,
  ) => Promise<boolean>;
  /** Render this next to, not inside, another dialog: Escape would otherwise close both. */
  readonly dialog: JSX.Element | null;
}

export function useStepUp(): StepUp {
  const [request, setRequest] = useState<OpenRequest | null>(null);

  const guard = useCallback<StepUp['guard']>(async (purpose, action) => {
    try {
      await action();
      return true;
    } catch (err) {
      if (!(err instanceof RelayApiError && err.code === 'STEP_UP_REQUIRED')) throw err;
    }
    const proof = await new Promise<string | null>((resolve) => {
      const own: OpenRequest = {
        purpose,
        // An answer can arrive after this check was cancelled. It must not close the next one.
        settle: (value) => {
          setRequest((current) => (current === own ? null : current));
          resolve(value);
        },
      };
      setRequest(own);
    });
    if (proof === null) return false;
    await action(proof);
    return true;
  }, []);

  return {
    guard,
    dialog: request ? (
      <StepUpDialog
        purpose={request.purpose}
        onProof={request.settle}
        onCancel={() => request.settle(null)}
      />
    ) : null,
  };
}
