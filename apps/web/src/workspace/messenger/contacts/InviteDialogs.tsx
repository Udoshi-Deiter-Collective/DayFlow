import { type JSX, useState } from 'react';
import { MaskedText } from '../../privacy/MaskedText';
import { ErrorLine, Field } from '../../ui/Field';
import { HandoffLinks } from '../handoff/HandoffLinks';
import { MessengerScreen, type ScreenAction } from '../MessengerScreen';
import type { Contact, ContactsApi, Invite, InviteKind } from './contactsApi';
import { InviteQr } from './InviteQr';
import { inviteLink, readInvite, spelledCode } from './inviteLink';

export const FAILED = 'This didn’t work. Try again later.';
const NO_INVITE =
  'You can’t make an invite right now. DayFlow allows a few new invites a day. Try again tomorrow.';
const REFUSED = 'This invite can’t be used. Ask the person for a new one.';

export const timeOf = (iso: string): string =>
  new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

interface Made {
  readonly invite: Invite;
  readonly token: string;
}

/** Both ways are offered to everyone with the same words. Nothing here may mention an age. */
export function MakeInvite({
  api,
  onMade,
  onCancel,
}: {
  readonly api: Pick<ContactsApi, 'makeInvite'>;
  readonly onMade: (made: Made) => void;
  readonly onCancel: () => void;
}): JSX.Element {
  const [kind, setKind] = useState<InviteKind>('link');
  const [isWorking, setIsWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const make = async (): Promise<void> => {
    setIsWorking(true);
    setError(null);
    const made = await api.makeInvite(kind);
    if (made.kind === 'made') return onMade(made);
    setIsWorking(false);
    setError(made.kind === 'refused' ? NO_INVITE : FAILED);
  };
  const way = (value: InviteKind, label: string, hint: string): JSX.Element => (
    <label className="df-tune-radio">
      <input
        type="radio"
        name="df-invite-kind"
        checked={kind === value}
        onChange={() => setKind(value)}
      />
      <span className="df-tune-radio__text">
        <span className="df-tune-radio__label">{label}</span>
        <span className="df-contacts__hint">{hint}</span>
      </span>
    </label>
  );
  return (
    <MessengerScreen
      heading="Invite someone"
      isForm
      actions={[
        { label: 'Make invite', style: 'primary', isBusy: isWorking, onPress: () => void make() },
        { label: 'Cancel', onPress: onCancel },
      ]}
    >
      <fieldset className="df-contacts__ways">
        <legend>How do you want to do it?</legend>
        {way('link', 'Send a link', 'Works for 3 days, for one person.')}
        {way(
          'code',
          'You’re together: show a code',
          'Works for 5 minutes. Read it out or show it.',
        )}
      </fieldset>
      <ErrorLine>{error}</ErrorLine>
    </MessengerScreen>
  );
}

/** The only time that the link or code is shown. */
export function ShowInvite({
  made: { invite, token },
  masked,
  onAnother,
  onDone,
}: {
  readonly made: Made;
  readonly masked: boolean;
  readonly onAnother: () => void;
  readonly onDone: () => void;
}): JSX.Element {
  const [status, setStatus] = useState('');
  const done: ScreenAction = { label: 'Done', onPress: onDone };
  if (invite.kind === 'code') {
    return (
      <MessengerScreen
        heading="Your code"
        actions={[
          { ...done, style: 'primary' },
          { label: 'Make a new code', onPress: onAnother },
        ]}
      >
        <p className="df-contacts__code">
          <span aria-hidden="true">{token}</span>
          <span className="df-visually-hidden">{spelledCode(token)}</span>
        </p>
        <p>Ask the other person to open Messages, Contacts, “I have an invite”, and type it.</p>
        <p>Works until {timeOf(invite.expiresAt)}.</p>
      </MessengerScreen>
    );
  }
  const link = inviteLink(token);
  const copy = (): void => {
    void navigator.clipboard.writeText(link).then(
      () => setStatus('Copied.'),
      () => setStatus('Copying didn’t work. Select the link and copy it.'),
    );
  };
  const share: ScreenAction = {
    label: 'Share…',
    // Closing the share window is no error.
    onPress: () => void navigator.share({ url: link }).catch(() => undefined),
  };
  return (
    <MessengerScreen
      heading="Your link"
      status={status}
      actions={[
        { label: 'Copy link', style: 'primary', onPress: copy },
        ...('share' in navigator ? [share] : []),
        done,
      ]}
    >
      <input
        className="df-tasks__input"
        aria-label="Your link"
        readOnly
        value={link}
        onFocus={(event) => event.target.select()}
      />
      <HandoffLinks text={link} />
      <InviteQr link={link} masked={masked} />
      <p>
        Send it only to the person you mean. Whoever opens it first can use it. You still decide
        before they become a contact.
      </p>
      <p>You can’t see this link again after closing.</p>
    </MessengerScreen>
  );
}

/** For a link or a code of someone else. Every refusal reads the same (T-04-14). */
export function UseInvite({
  api,
  first,
  myName,
  masked,
  refresh,
  onSettled,
  onClose,
}: {
  readonly api: Pick<ContactsApi, 'redeem'>;
  /** From the link that opened the page. */
  readonly first: string;
  readonly myName: string | null;
  readonly masked: boolean;
  readonly refresh: () => Promise<readonly Contact[] | null>;
  /** The invite is used, or the person does not want it: it may be forgotten. */
  readonly onSettled: () => void;
  readonly onClose: () => void;
}): JSX.Element {
  const [value, setValue] = useState(first);
  const [isWorking, setIsWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Their name is known only now. */
  const [sentTo, setSentTo] = useState<{ readonly name: string | null } | null>(null);
  const send = async (): Promise<void> => {
    setError(null);
    if (value.trim() === '') return setError('Enter a link or a code.');
    const token = readInvite(value);
    if (token === null) return setError(REFUSED);
    setIsWorking(true);
    const result = await api.redeem(token);
    if (result.kind === 'sent') {
      onSettled();
      const contact = (await refresh())?.find(({ id }) => id === result.contactId);
      return setSentTo({ name: contact?.displayName ?? null });
    }
    setIsWorking(false);
    setError(result.kind === 'refused' ? REFUSED : FAILED);
  };
  if (sentTo !== null) {
    const who = <MaskedText text={sentTo.name ?? 'The other person'} masked={masked} />;
    return (
      <MessengerScreen
        key="sent"
        heading="Request sent"
        actions={[{ label: 'Done', style: 'primary', onPress: onClose }]}
      >
        <p>
          {who} has to accept it. After that, you’ll find{' '}
          {sentTo.name === null ? 'them' : <MaskedText text={sentTo.name} masked={masked} />} in
          your contacts.
        </p>
      </MessengerScreen>
    );
  }
  return (
    <MessengerScreen
      key="use"
      heading="Use an invite"
      isForm
      actions={[
        { label: 'Send request', style: 'primary', isBusy: isWorking, onPress: () => void send() },
        {
          label: 'Cancel',
          onPress: () => {
            onSettled();
            onClose();
          },
        },
      ]}
    >
      <Field
        label="Link or code"
        autoComplete="off"
        autoCapitalize="none"
        value={value}
        error={error}
        onChange={setValue}
      />
      <p>
        The other person will see your name for messages
        {myName === null ? (
          ''
        ) : (
          <>
            , “<MaskedText text={myName} masked={masked} />
            ”,
          </>
        )}{' '}
        and decides whether to accept.
      </p>
    </MessengerScreen>
  );
}
