import { type JSX, type ReactNode, useEffect, useRef, useState } from 'react';
import {
  type AccountProfileResponse,
  authApi,
  type PasskeySummary,
  runBrowserPasskeyRegister,
} from '../api/authApi';
import { Icon } from '../ui/Icon';
import { addFailure, lastPasskeyQuestion, passkeyDates } from './passkeyTexts';
import type { StepUp } from './StepUpDialog';

/** What the last action did. It stays on the page until the next one. */
export interface SignInNotice {
  readonly text: string;
  readonly failed?: boolean;
  /** Passkeys to mark as new. */
  readonly added?: readonly string[];
}

export interface PasskeySectionProps {
  readonly profile: AccountProfileResponse;
  readonly notice: SignInNotice | null;
  readonly onNotice: (notice: SignInNotice | null) => void;
  /** Load the account again. Resolves to null when that failed. */
  readonly reload: () => Promise<AccountProfileResponse | null>;
  readonly guard: StepUp['guard'];
  readonly askForClick: () => Promise<boolean>;
  /** Put focus on the title of the section, when the control that had it is gone. */
  readonly focusTitle: () => void;
}

function Question({ children }: { readonly children: ReactNode }): JSX.Element {
  const title = useRef<HTMLHeadingElement | null>(null);
  useEffect(() => title.current?.focus(), []);
  return (
    <div className="df-acct-question">
      <h4 ref={title} tabIndex={-1}>
        Remove your last passkey?
      </h4>
      {children}
    </div>
  );
}

export function PasskeySection({
  profile,
  notice,
  onNotice,
  reload,
  guard,
  askForClick,
  focusTitle,
}: PasskeySectionProps): JSX.Element {
  const [question, setQuestion] = useState<{
    readonly passkey: PasskeySummary;
    readonly text: string;
  } | null>(null);
  const opener = useRef<HTMLButtonElement | null>(null);

  const add = async (): Promise<void> => {
    onNotice(null);
    setQuestion(null);
    const before = new Set(profile.passkeys.map(({ id }) => id));
    let failure: ReturnType<typeof addFailure> | null = null;
    try {
      const done = await guard('passkey.add', (stepUpProof) =>
        runBrowserPasskeyRegister(authApi, { stepUpProof, askForClick }),
      );
      if (!done) return;
    } catch (err) {
      failure = addFailure(err);
    }
    // The list decides: an answer can get lost after the relay has stored the passkey.
    const added = (await reload())?.passkeys.filter(({ id }) => !before.has(id)) ?? [];
    const [first] = added;
    if (first) {
      onNotice({
        text: `Passkey “${first.label}” was added. It is marked “New” in the list.`,
        added: added.map(({ id }) => id),
      });
    } else if (failure) {
      onNotice({ text: failure.text, failed: failure.kind !== 'exists' });
    } else {
      onNotice({ text: 'The passkey was added, but DayFlow could not load the list again.' });
    }
  };

  const remove = async (passkey: PasskeySummary): Promise<void> => {
    setQuestion(null);
    onNotice(null);
    try {
      const done = await guard('passkey.remove', (stepUpProof) =>
        authApi.deletePasskey(passkey.id, stepUpProof),
      );
      if (!done) return;
      onNotice({ text: `Passkey “${passkey.label}” was removed.` });
      focusTitle();
      await reload();
    } catch (err) {
      onNotice({
        text: `The passkey was not removed. ${err instanceof Error ? err.message : 'Try again.'}`,
        failed: true,
      });
    }
  };

  const startRemoving = async (passkey: PasskeySummary): Promise<void> => {
    if (profile.passkeys.length > 1) return remove(passkey);
    setQuestion(null);
    onNotice(null);
    try {
      const text = lastPasskeyQuestion(profile, await authApi.getProviders());
      setQuestion({ passkey, text });
    } catch {
      onNotice({
        text: 'This is your last passkey, and DayFlow could not check how else you can sign in. It was not removed. Check your connection and try again.',
        failed: true,
      });
    }
  };

  return (
    <>
      <div className="df-acct-list">
        {profile.passkeys.length > 0 ? (
          profile.passkeys.map((passkey) => (
            <div key={passkey.id} className="df-acct-row">
              <div>
                <strong>
                  {passkey.label}
                  {notice?.added?.includes(passkey.id) ? (
                    <>
                      {' '}
                      <span className="df-ws-badge">New</span>
                    </>
                  ) : null}
                </strong>
                <small>
                  {passkey.backedUp ? 'Synced to your other devices' : 'On one device only'}
                </small>
                <small>{passkeyDates(passkey)}</small>
              </div>
              <button
                type="button"
                className="df-auth-btn df-auth-btn--danger"
                aria-label={`Remove ${passkey.label}. ${passkeyDates(passkey)}`}
                onClick={(event) => {
                  opener.current = event.currentTarget;
                  void startRemoving(passkey);
                }}
              >
                Remove
              </button>
            </div>
          ))
        ) : (
          <small className="df-auth-muted">No passkeys registered yet.</small>
        )}
      </div>
      {question ? (
        <Question>
          <p>{question.text}</p>
          <div className="df-auth-inline-row">
            <button
              type="button"
              className="df-auth-btn df-auth-btn--danger"
              onClick={() => {
                focusTitle();
                void remove(question.passkey);
              }}
            >
              Yes, remove it
            </button>
            <button
              type="button"
              className="df-auth-btn df-auth-btn--soft"
              onClick={() => {
                opener.current?.focus();
                setQuestion(null);
              }}
            >
              Keep passkey
            </button>
          </div>
        </Question>
      ) : null}
      <p className="df-auth-copy df-acct-notice" role="status">
        {notice && !notice.failed ? notice.text : ''}
      </p>
      {notice?.failed ? (
        <p className="df-auth-copy df-acct-failure" role="alert">
          {notice.text}
        </p>
      ) : null}
      <button type="button" className="df-auth-btn df-auth-btn--soft" onClick={() => void add()}>
        <Icon name="plus" size={15} />
        <span>Add passkey on this device</span>
      </button>
    </>
  );
}
