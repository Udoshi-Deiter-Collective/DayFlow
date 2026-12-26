import { type JSX, type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { MaskedText } from '../../privacy/MaskedText';
import type { ContactsApi } from '../contacts/contactsApi';
import { FAILED } from '../contacts/InviteDialogs';
import type { ListedPerson, PeopleAnswer, PeopleApi } from './peopleApi';
import './people.css';

const AGAIN_MS = 15_000;

export interface PeopleListProps {
  readonly api: PeopleApi;
  readonly contacts: Pick<ContactsApi, 'accept' | 'decline'>;
  readonly masked: boolean;
  readonly onBack: () => void;
  /** A request or contact changed. */
  readonly onChanged: () => void;
  readonly onMessage: (userId: string) => void;
  /** Where the buttons for voice and video calls with a contact go. */
  readonly callActions?: (person: { readonly userId: string; readonly name: string }) => ReactNode;
}

/** Asks when opened, and every 15 seconds while it can be seen. */
function useListed(api: PeopleApi) {
  const [answer, setAnswer] = useState<PeopleAnswer | 'off' | null>(null);
  const latest = useRef(0);
  const refresh = useCallback(async () => {
    latest.current += 1;
    const mine = latest.current;
    const next = await api.list();
    // After an outage the last list stays.
    if (mine === latest.current && next !== null) setAnswer(next);
  }, [api]);
  useEffect(() => {
    const look = (): void => {
      if (document.visibilityState === 'visible') void refresh();
    };
    look();
    const timer = setInterval(look, AGAIN_MS);
    window.addEventListener('focus', look);
    return () => {
      latest.current += 1;
      clearInterval(timer);
      window.removeEventListener('focus', look);
    };
  }, [refresh]);
  return { answer, refresh };
}

export function PeopleList(props: PeopleListProps): JSX.Element {
  const { api, contacts, masked, onBack, onChanged, onMessage, callActions } = props;
  const { answer, refresh } = useListed(api);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [isWorking, setIsWorking] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);

  const act = async (work: () => Promise<boolean>, done: string): Promise<void> => {
    if (isWorking) return;
    setIsWorking(true);
    setStatus('');
    const hasWorked = await work().catch(() => false);
    setStatus(hasWorked ? done : FAILED);
    await refresh();
    onChanged();
    setIsWorking(false);
  };
  const button = (label: string, name: string, onClick: () => void, isPrimary = false) => (
    <button
      type="button"
      className={`df-auth-btn df-auth-btn--${isPrimary ? 'primary' : 'soft'}`}
      aria-label={masked ? label : `${label}: ${name}`}
      aria-disabled={isWorking || undefined}
      onClick={onClick}
    >
      {label}
    </button>
  );
  const actionsFor = ({ id, displayName: name, contact }: ListedPerson): ReactNode => {
    if (contact === null) {
      return button('Send request', name, () => void act(() => api.request(id), 'Request sent.'));
    }
    if (contact.status === 'requested') {
      if (!contact.isMineToAnswer) return <small>Request sent</small>;
      return (
        <>
          <small>Wants to be your contact</small>
          {button(
            'Accept',
            name,
            () => void act(() => contacts.accept(contact.id), 'You are now contacts.'),
            true,
          )}
          {button(
            'Decline',
            name,
            () => void act(() => contacts.decline(contact.id), 'Request declined.'),
          )}
        </>
      );
    }
    const { userId } = contact;
    if (userId === null) return null;
    return (
      <>
        {button('Message', name, () => onMessage(userId))}
        {callActions?.({ userId, name })}
      </>
    );
  };

  const body = (): JSX.Element => {
    if (answer === null) return <p>Loading…</p>;
    if (answer === 'off') return <p>The People list is only for people who are 18 or older.</p>;
    if (answer.isNoticeNeeded) {
      return (
        <div className="df-chats__none">
          <p>
            <strong>Your name and online status will be visible.</strong> Everyone on DayFlow
            Messenger who is 18 or older can see your name for messages and whether you are online,
            and can ask to be your contact. You see the same of them. Your email address is not
            shown. You are not listed until you choose to be.
          </p>
          <button
            type="button"
            className="df-auth-btn df-auth-btn--primary"
            aria-disabled={isWorking || undefined}
            onClick={() => void act(api.join, 'You are now listed.')}
          >
            Show me in People
          </button>
          <button type="button" className="df-auth-btn df-auth-btn--soft" onClick={onBack}>
            Not now
          </button>
        </div>
      );
    }
    const wanted = search.trim().toLocaleLowerCase();
    const found = answer.people.filter((person) =>
      person.displayName.toLocaleLowerCase().includes(wanted),
    );
    return (
      <>
        <input
          type="search"
          className="df-people__search"
          aria-label="Search people by name"
          placeholder="Search by name"
          autoComplete="off"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <p className="df-people__hint">
          Everyone here can see your name and whether you are online.
        </p>
        <button
          type="button"
          className="df-auth-btn df-auth-btn--soft"
          aria-disabled={isWorking || undefined}
          onClick={() => void act(api.leave, 'You are no longer listed or shown as online.')}
        >
          Remove me from People
        </button>
        {found.length === 0 ? (
          <p>{answer.people.length === 0 ? 'Nobody else is here yet.' : 'No one by that name.'}</p>
        ) : (
          <ul aria-label="People">
            {found.map((person) => (
              <li key={person.id} className="df-people__row">
                <span className="df-people__name">
                  <MaskedText text={person.displayName} masked={masked} />
                </span>
                <small
                  className={
                    person.isOnline ? 'df-people__state df-people__state--on' : 'df-people__state'
                  }
                >
                  {person.isOnline ? 'Online' : 'Offline'}
                </small>
                <span className="df-people__actions">{actionsFor(person)}</span>
              </li>
            ))}
          </ul>
        )}
      </>
    );
  };

  return (
    <nav className="df-chats__list" aria-label="People">
      <header>
        <h2 ref={heading} tabIndex={-1}>
          People
        </h2>
        <button type="button" className="df-auth-btn df-auth-btn--soft" onClick={onBack}>
          Chats
        </button>
      </header>
      <div className="df-chats__scroll">{body()}</div>
      <p role="status" className="df-people__hint">
        {status}
      </p>
    </nav>
  );
}
