import { newRecoveryCode, PASSPHRASE_MIN, WrongSecretError } from '@dayflow/sync';
import { type FormEvent, type JSX, type ReactNode, useId, useState } from 'react';
import { RelayApiError } from '../api/relayClient';
import { downloadFile } from '../state/contentFiles';
import { Dialog } from '../ui/Dialog';
import { LossError, type SetUpIntent, type SyncController } from './controller';
import type { SyncProblem, SyncStatus } from './syncStatus';
import '../tasks/tasks.css';
import './sync.css';

export interface SyncDialogProps {
  readonly controller: SyncController;
  readonly status: SyncStatus;
  /** Open at “new passphrase”, after a device was removed. */
  readonly startReplacing: boolean;
  readonly onClose: () => void;
}

const PROBLEMS: Readonly<Record<SyncProblem, string>> = {
  offline: 'The server cannot be reached. Sync continues by itself when it can.',
  full: 'Your sync space is full, so new changes stay on this device. Remove large files from your pages, then delete unused files from the Notebook trash.',
  damaged:
    'A change on the server failed its security check, so sync stopped before using it. Your content here is unchanged. Changing the passphrase makes a new synced copy from this device.',
  'too-large':
    'One page is too large to sync and stays on this device only. Move part of it to another page. Everything else is synced.',
  storage: 'This browser could not read or save your content. Reload DayFlow and try again.',
};

const messageOf = (err: unknown): string => {
  if (err instanceof WrongSecretError) return 'That passphrase or recovery code does not match.';
  if (err instanceof LossError) {
    return 'Something in the synced copy is damaged and could not be saved to this device. Your other devices may still have it. Replacing the copy now removes it from the server.';
  }
  if (err instanceof RelayApiError) return err.message;
  return 'That did not work. Check your connection and try again.';
};

/** Runs one action at a time and shows why it failed. */
const useAction = () => {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (work: () => Promise<void>): Promise<boolean> => {
    setBusy(true);
    setError(null);
    // Deriving the key keeps the browser busy for a moment; let it draw the button first.
    await new Promise((resolve) => setTimeout(resolve, 50));
    try {
      await work();
      return true;
    } catch (err) {
      setError(messageOf(err));
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, setError, run };
};

function Field(props: {
  readonly label: string;
  readonly hint?: string;
  readonly type?: 'text' | 'password';
  readonly autoComplete: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
}): JSX.Element {
  const id = useId();
  const { label, hint, type = 'text', autoComplete, value, onChange } = props;
  return (
    <div className="df-tasks__field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        className="df-tasks__input"
        type={type}
        autoComplete={autoComplete}
        spellCheck={false}
        aria-describedby={hint === undefined ? undefined : `${id}-hint`}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      {hint === undefined ? null : (
        <p id={`${id}-hint`} className="df-tasks__hint">
          {hint}
        </p>
      )}
    </div>
  );
}

const ErrorLine = ({ children }: { readonly children: ReactNode }): JSX.Element | null =>
  children === null ? null : (
    <p className="df-tasks__error" role="alert">
      {children}
    </p>
  );

/** Choose a passphrase, save the recovery code, prove it was saved, then turn sync on. */
function SetUp({
  controller,
  intent,
  onDone,
  onCancel,
}: {
  readonly controller: SyncController;
  readonly intent: SetUpIntent;
  readonly onDone: () => void;
  readonly onCancel: () => void;
}): JSX.Element {
  const { busy, error, setError, run } = useAction();
  const replacing = intent !== 'new';
  const [lossy, setLossy] = useState(false);
  const [passphrase, setPassphrase] = useState('');
  const [again, setAgain] = useState('');
  const [code, setCode] = useState<string | null>(null);
  const [typed, setTyped] = useState('');

  const choose = (e: FormEvent): void => {
    e.preventDefault();
    if (passphrase.length < PASSPHRASE_MIN) {
      setError(`Use at least ${PASSPHRASE_MIN} characters.`);
    } else if (passphrase !== again) {
      setError('The two passphrases are different.');
    } else {
      setError(null);
      setCode(newRecoveryCode());
    }
  };
  const turnOn = async (how: SetUpIntent): Promise<void> => {
    if (code === null) return;
    const work = async (): Promise<void> => {
      try {
        await controller.setUp(passphrase, code, how);
      } catch (err) {
        setLossy(err instanceof LossError);
        throw err;
      }
    };
    if (await run(work)) onDone();
  };
  const finish = (e: FormEvent): void => {
    e.preventDefault();
    if (code === null) return;
    if (typed.trim().toUpperCase() !== code.slice(-5)) {
      setError('That is not the last group of your recovery code.');
      return;
    }
    void turnOn(intent);
  };

  if (code === null) {
    return (
      <form className="df-sync" onSubmit={choose}>
        <p>
          {replacing
            ? 'This replaces the synced copy with a new one made from this device. Your other devices will ask for the new passphrase; what is saved on them stays and is merged in.'
            : 'Your tasks, pages and files are encrypted on this device before they are sent. The server stores them but cannot read them. It can see how much you store and when it changes. Tasks added through Glance are the exception: its assistant keeps its own readable copy.'}
        </p>
        <Field
          label="New sync passphrase"
          hint={`At least ${PASSPHRASE_MIN} characters. Four or more unrelated words work well. Do not reuse a password.`}
          type="password"
          autoComplete="new-password"
          value={passphrase}
          onChange={setPassphrase}
        />
        <Field
          label="Repeat the passphrase"
          type="password"
          autoComplete="new-password"
          value={again}
          onChange={setAgain}
        />
        <ErrorLine>{error}</ErrorLine>
        <div className="df-sync__actions">
          <button type="submit" className="df-bento-cta">
            Continue
          </button>
          <button type="button" className="df-bento-pill-btn" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </form>
    );
  }
  return (
    <form className="df-sync" onSubmit={finish}>
      <p>
        Save this recovery code somewhere safe, away from this device. It opens your synced copy if
        you forget the passphrase. If you lose both, nobody can recover the synced copy, including
        us.
      </p>
      <p className="df-sync__code" data-testid="recovery-code">
        {code.split('-').map((group) => (
          <span key={group}>{group}</span>
        ))}
      </p>
      <div className="df-sync__actions">
        <button
          type="button"
          className="df-bento-pill-btn"
          onClick={() =>
            downloadFile(
              'dayflow-recovery-code.txt',
              'text/plain',
              `DayFlow sync recovery code\n\n${code}\n`,
            )
          }
        >
          Download as a file
        </button>
      </div>
      <Field
        label="To confirm, type the last group of the code"
        autoComplete="off"
        value={typed}
        onChange={setTyped}
      />
      <ErrorLine>{error}</ErrorLine>
      <div className="df-sync__actions">
        <button type="submit" className="df-bento-cta" disabled={busy}>
          {busy ? 'Encrypting…' : replacing ? 'Change passphrase' : 'Turn on sync'}
        </button>
        {lossy ? (
          <button
            type="button"
            className="df-bento-pill-btn"
            disabled={busy}
            onClick={() => void turnOn('replace-anyway')}
          >
            Replace it anyway
          </button>
        ) : null}
        <button type="button" className="df-bento-pill-btn" disabled={busy} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function Unlock({
  controller,
  replaced,
  onReplace,
}: {
  readonly controller: SyncController;
  readonly replaced: boolean;
  readonly onReplace: () => void;
}): JSX.Element {
  const { busy, error, run } = useAction();
  const [typed, setTyped] = useState('');
  const submit = (e: FormEvent): void => {
    e.preventDefault();
    if (typed !== '') void run(() => controller.unlock(typed));
  };
  return (
    <form className="df-sync" onSubmit={submit}>
      <p>
        {replaced
          ? 'The sync passphrase was changed on another device. Enter the new one to continue. Everything on this device is still here and will be merged.'
          : 'Your account has an encrypted synced copy. Enter its passphrase to sync this device. What is already here is kept and merged.'}
      </p>
      <Field
        label="Sync passphrase or recovery code"
        type="password"
        autoComplete="current-password"
        value={typed}
        onChange={setTyped}
      />
      <ErrorLine>{error}</ErrorLine>
      <div className="df-sync__actions">
        <button type="submit" className="df-bento-cta" disabled={busy}>
          {busy ? 'Unlocking…' : 'Unlock sync'}
        </button>
      </div>
      <section className="df-sync__more">
        <h3>Lost both?</h3>
        <p>
          The synced copy cannot be opened without one of them. You can replace it with a new one
          made from this device. Anything that exists only in the old copy is lost.
        </p>
        <div className="df-sync__actions">
          <button type="button" className="df-bento-pill-btn" onClick={onReplace}>
            Replace the synced copy
          </button>
        </div>
      </section>
    </form>
  );
}

function Running({
  controller,
  status,
  onReplace,
}: {
  readonly controller: SyncController;
  readonly status: Extract<SyncStatus, { kind: 'on' }>;
  readonly onReplace: () => void;
}): JSX.Element {
  const { busy, error, run } = useAction();
  const [confirming, setConfirming] = useState(false);
  const { problem, syncedAt, missingFiles } = status;
  return (
    <div className="df-sync">
      <p role="status">
        {problem !== null
          ? PROBLEMS[problem]
          : syncedAt === null
            ? 'Syncing for the first time. You can close this and keep working.'
            : `${missingFiles === 0 ? 'Everything is synced.' : `Pages and tasks are synced. ${missingFiles === 1 ? 'One file is' : `${missingFiles} files are`} not here yet: open DayFlow on the device that added ${missingFiles === 1 ? 'it' : 'them'}.`} Last checked at ${new Date(syncedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.`}
      </p>
      <ErrorLine>{error}</ErrorLine>
      <div className="df-sync__actions">
        <button
          type="button"
          className="df-bento-cta"
          disabled={busy}
          onClick={() => void run(controller.refresh)}
        >
          Sync now
        </button>
        <button type="button" className="df-bento-pill-btn" disabled={busy} onClick={onReplace}>
          Change passphrase
        </button>
        <button
          type="button"
          className="df-bento-pill-btn"
          disabled={busy}
          onClick={() => void run(controller.stopHere)}
        >
          Turn off on this device
        </button>
      </div>
      <section className="df-sync__more">
        <h3>Delete the synced copy</h3>
        <p>
          This removes it from the server and stops sync everywhere. Content on your devices stays.
        </p>
        <div className="df-sync__actions">
          {confirming ? (
            <>
              <button
                type="button"
                className="df-bento-cta"
                disabled={busy}
                onClick={() => void run(controller.deleteCopy)}
              >
                Yes, delete the synced copy
              </button>
              <button
                type="button"
                className="df-bento-pill-btn"
                disabled={busy}
                onClick={() => setConfirming(false)}
              >
                Keep it
              </button>
            </>
          ) : (
            <button
              type="button"
              className="df-bento-pill-btn"
              disabled={busy}
              onClick={() => setConfirming(true)}
            >
              Delete the synced copy…
            </button>
          )}
        </div>
      </section>
    </div>
  );
}

export function SyncDialog({
  controller,
  status,
  startReplacing,
  onClose,
}: SyncDialogProps): JSX.Element {
  /** Fixed when the user chooses it: what they agreed to must not change under them. */
  const [replacing, setReplacing] = useState<SetUpIntent | null>(startReplacing ? 'replace' : null);
  const body = (): JSX.Element => {
    if (replacing !== null || status.kind === 'off') {
      return (
        <SetUp
          controller={controller}
          intent={replacing ?? 'new'}
          onDone={() => setReplacing(null)}
          onCancel={() => (replacing !== null && !startReplacing ? setReplacing(null) : onClose())}
        />
      );
    }
    switch (status.kind) {
      case 'locked':
        return (
          <Unlock
            controller={controller}
            replaced={status.replaced}
            onReplace={() => setReplacing('replace-anyway')}
          />
        );
      case 'on':
        return (
          <Running
            controller={controller}
            status={status}
            onReplace={() => setReplacing('replace')}
          />
        );
      default:
        return <p>Checking…</p>;
    }
  };
  return (
    <Dialog open onClose={onClose} title="Encrypted sync">
      {body()}
    </Dialog>
  );
}
