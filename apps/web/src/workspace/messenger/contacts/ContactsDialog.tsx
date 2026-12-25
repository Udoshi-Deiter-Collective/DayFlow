import { type JSX, type ReactNode, useRef, useState } from 'react';
import { MaskedText } from '../../privacy/MaskedText';
import { Dialog } from '../../ui/Dialog';
import { ActionMenu, type MenuEntry } from '../ActionMenu';
import { MessengerScreen } from '../MessengerScreen';
import type { Contact, ContactsApi, Invite } from './contactsApi';
import { FAILED, MakeInvite, ShowInvite, UseInvite } from './InviteDialogs';
import { forgetInvite } from './inviteLink';
import type { People } from './usePeople';
import './contacts.css';

/** What the list hands on. A missing one hides its entry. */
export interface ContactActions {
  readonly onWrite?: (contact: Contact) => void;
  readonly onNewGroup?: () => void;
  /** Without a message of this person there is nothing to report. */
  readonly canReport?: (contact: Contact) => boolean;
  readonly onReport?: (contact: Contact) => void;
  readonly onRemove?: (contact: Contact) => void;
  readonly onBlock?: (contact: Contact) => void;
  readonly onCompare?: (contact: Contact) => void;
}

export type ContactsView =
  | { readonly kind: 'list' | 'invite' | 'new_chat' }
  | { readonly kind: 'use'; readonly secret: string }
  | { readonly kind: 'request'; readonly contact: Contact }
  | { readonly kind: 'made'; readonly made: { readonly invite: Invite; readonly token: string } };

export interface ContactsDialogProps {
  readonly api: ContactsApi;
  readonly people: People;
  readonly actions: ContactActions;
  readonly masked: boolean;
  readonly first: ContactsView;
  readonly onClose: () => void;
}

const day = (iso: string): string =>
  new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'long' });
const dayAndTime = (iso: string): string =>
  new Date(iso).toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });

const entriesFor = (contact: Contact, actions: ContactActions): readonly MenuEntry[] =>
  (
    [
      ['Compare emoji', actions.onCompare],
      ['Report', actions.canReport?.(contact) === false ? undefined : actions.onReport],
      ['Remove contact', actions.onRemove],
      ['Block', actions.onBlock],
    ] as const
  ).flatMap(([label, act]) => (act === undefined ? [] : [{ label, onSelect: () => act(contact) }]));

/** M4: everything about contacts in one dialog. */
export function ContactsDialog(props: ContactsDialogProps): JSX.Element {
  const { api, people, actions, masked, first, onClose } = props;
  const [view, setView] = useState<ContactsView>(first);
  const toList = (): void => setView({ kind: 'list' });
  const screen = (): JSX.Element => {
    switch (view.kind) {
      case 'list':
        return <ContactList {...props} onView={setView} />;
      case 'new_chat':
        return <NewChat {...props} onView={setView} />;
      case 'invite':
        return (
          <MakeInvite
            api={api}
            onMade={(made) => {
              void people.refresh();
              setView({ kind: 'made', made });
            }}
            onCancel={toList}
          />
        );
      case 'made':
        return (
          <ShowInvite
            key={view.made.invite.id}
            made={view.made}
            masked={masked}
            onAnother={() => setView({ kind: 'invite' })}
            onDone={toList}
          />
        );
      case 'use':
        return (
          <UseInvite
            api={api}
            first={view.secret}
            myName={people.myName}
            masked={masked}
            refresh={people.refresh}
            onSettled={forgetInvite}
            onClose={toList}
          />
        );
      case 'request':
        return (
          <Request
            api={api}
            contact={view.contact}
            masked={masked}
            onBlock={actions.onBlock}
            onAnswered={() => {
              void people.refresh();
              onClose();
            }}
          />
        );
    }
  };
  return (
    <Dialog
      open
      onClose={onClose}
      // A slip of the mouse would lose a link that is shown once, or a typed code.
      closeOnBackdrop={!['made', 'use'].includes(view.kind)}
      title="DayFlow Messenger"
      className="df-msg-dialog"
    >
      {screen()}
    </Dialog>
  );
}

function Request({
  api,
  contact,
  masked,
  onBlock,
  onAnswered,
}: {
  readonly api: ContactsApi;
  readonly contact: Contact;
  readonly masked: boolean;
  readonly onBlock: ContactActions['onBlock'];
  readonly onAnswered: () => void;
}): JSX.Element {
  const [isWorking, setIsWorking] = useState(false);
  const [status, setStatus] = useState('');
  const answer = async (accepts: boolean): Promise<void> => {
    setIsWorking(true);
    setStatus('');
    if (await (accepts ? api.accept(contact.id) : api.decline(contact.id))) return onAnswered();
    setIsWorking(false);
    setStatus(FAILED);
  };
  const who = <MaskedText text={contact.displayName} masked={masked} />;
  return (
    <MessengerScreen
      heading={
        masked
          ? 'Someone wants to be your contact'
          : `${contact.displayName} wants to be your contact`
      }
      status={status}
      actions={[
        {
          label: 'Accept',
          style: 'primary',
          isBusy: isWorking,
          onPress: () => void answer(true),
        },
        { label: 'Decline', isBusy: isWorking, onPress: () => void answer(false) },
        ...(onBlock === undefined ? [] : [{ label: 'Block', onPress: () => onBlock(contact) }]),
      ]}
      footer={<p>{who} isn’t told if you decline.</p>}
    >
      <p>
        {who} asked on {day(contact.updatedAt)}, with an invite from you. The name is what this
        person typed. DayFlow doesn’t check it.
      </p>
      <p>After you accept, you can both write to each other.</p>
    </MessengerScreen>
  );
}

/** A name with its buttons. On a narrow screen the buttons stack under it. */
const Row = ({
  children,
  buttons,
}: {
  readonly children: ReactNode;
  readonly buttons: ReactNode;
}): JSX.Element => (
  <li className="df-contacts__row">
    <span className="df-contacts__name">{children}</span>
    <span className="df-contacts__buttons">{buttons}</span>
  </li>
);

function Section({
  title,
  children,
}: {
  readonly title: string;
  readonly children: readonly JSX.Element[];
}): JSX.Element | null {
  if (children.length === 0) return null;
  return (
    <section className="df-contacts__section">
      <h4>{title}</h4>
      <ul>{children}</ul>
    </section>
  );
}

function ContactList({
  api,
  people,
  actions,
  masked,
  onView,
}: ContactsDialogProps & { readonly onView: (view: ContactsView) => void }): JSX.Element {
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const contacts = people.contacts ?? [];
  const requests = contacts.filter((c) => c.status === 'requested' && c.isMineToAnswer);
  const asked = contacts.filter((c) => c.status === 'requested' && !c.isMineToAnswer);
  const accepted = contacts.filter((c) => c.status === 'accepted');

  /** The focus goes to the next request, or to the heading, because the row disappears. */
  const act = async (id: string, change: () => Promise<boolean>): Promise<void> => {
    if (busy !== null) return;
    const waiting = requests.map((r) => r.id);
    const next = waiting[waiting.indexOf(id) + 1] ?? waiting.find((other) => other !== id);
    setBusy(id);
    setStatus('');
    const isDone = await change();
    if (isDone) await people.refresh();
    setBusy(null);
    if (!isDone) return setStatus(FAILED);
    const target =
      (waiting.includes(id) && next !== undefined
        ? root.current?.querySelector<HTMLElement>(`[data-request="${CSS.escape(next)}"]`)
        : null) ?? root.current?.querySelector<HTMLElement>('h3');
    target?.focus();
  };
  const button = (
    c: { readonly id: string },
    label: string,
    name: string,
    change: () => Promise<boolean>,
    mark: Readonly<Record<string, string>> = {},
  ): JSX.Element => (
    <button
      type="button"
      className="df-auth-btn df-auth-btn--soft"
      aria-label={name}
      aria-disabled={busy === c.id || undefined}
      onClick={() => void act(c.id, change)}
      {...mark}
    >
      {label}
    </button>
  );
  const called = (c: Contact): string => (masked ? 'this person' : c.displayName);
  return (
    <div ref={root}>
      <MessengerScreen
        heading="Contacts"
        actions={[
          { label: 'Invite someone', style: 'primary', onPress: () => onView({ kind: 'invite' }) },
          { label: 'I have an invite', onPress: () => onView({ kind: 'use', secret: '' }) },
        ]}
        status={status}
        footer={
          <div className="df-contacts">
            {people.contacts === null ? <p>Getting your contacts…</p> : null}
            <Section title="Wants to be your contact">
              {requests.map((c) => (
                <Row
                  key={c.id}
                  buttons={
                    <>
                      {button(c, 'Accept', `Accept ${called(c)}`, () => api.accept(c.id), {
                        'data-request': c.id,
                      })}
                      {button(c, 'Decline', `Decline ${called(c)}`, () => api.decline(c.id))}
                    </>
                  }
                >
                  <strong>
                    <MaskedText text={c.displayName} masked={masked} />
                  </strong>
                </Row>
              ))}
            </Section>
            <Section title="You asked">
              {asked.map((c) => (
                <Row
                  key={c.id}
                  buttons={button(c, 'Withdraw', `Withdraw your request to ${called(c)}`, () =>
                    api.remove(c.id),
                  )}
                >
                  <MaskedText text={c.displayName} masked={masked} /> · No answer yet
                </Row>
              ))}
            </Section>
            <Section title="Open invites">
              {(people.invites ?? []).map((i) => {
                const what = i.kind === 'link' ? 'Link' : 'Code';
                const until = `until ${dayAndTime(i.expiresAt)}`;
                return (
                  <Row
                    key={i.id}
                    buttons={button(i, 'Cancel', `Cancel ${what.toLowerCase()}, ${until}`, () =>
                      api.cancelInvite(i.id),
                    )}
                  >
                    {what} · {until}
                  </Row>
                );
              })}
            </Section>
            <Section title="Your contacts">
              {accepted.map((c) => (
                <Row
                  key={c.id}
                  buttons={
                    <>
                      {actions.onWrite === undefined ? null : (
                        <button
                          type="button"
                          className="df-auth-btn df-auth-btn--soft"
                          aria-label={`Write to ${called(c)}`}
                          onClick={() => actions.onWrite?.(c)}
                        >
                          Write
                        </button>
                      )}
                      <ActionMenu
                        name={`Actions for ${called(c)}`}
                        title={<MaskedText text={c.displayName} masked={masked} />}
                        entries={entriesFor(c, actions)}
                      />
                    </>
                  }
                >
                  <strong>
                    <MaskedText text={c.displayName} masked={masked} />
                  </strong>
                </Row>
              ))}
            </Section>
          </div>
        }
      />
    </div>
  );
}

function NewChat({
  people,
  actions,
  masked,
  onView,
}: ContactsDialogProps & { readonly onView: (view: ContactsView) => void }): JSX.Element {
  const accepted = (people.contacts ?? []).filter((c) => c.status === 'accepted');
  return (
    <MessengerScreen
      heading="New chat"
      actions={[
        ...(actions.onNewGroup === undefined || accepted.length === 0
          ? []
          : [{ label: 'New group', onPress: actions.onNewGroup }]),
        { label: 'Invite someone', onPress: () => onView({ kind: 'invite' }) },
      ]}
    >
      {accepted.length === 0 ? (
        <p>
          Messages only work with people you both agreed on. Make an invite and send it to someone
          you know.
        </p>
      ) : (
        <>
          <p>Choose a contact to start.</p>
          <ul className="df-contacts__choice">
            {accepted.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  className="df-ws-menu-item"
                  onClick={() => actions.onWrite?.(c)}
                >
                  <MaskedText text={c.displayName} masked={masked} />
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </MessengerScreen>
  );
}
