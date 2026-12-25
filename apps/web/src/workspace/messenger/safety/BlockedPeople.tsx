import { type JSX, useCallback, useEffect, useRef, useState } from 'react';
import { MaskedText } from '../../privacy/MaskedText';
import { FAILED, Failure, nameFor, useAttempt } from '../MessageDialog';
import { MessengerScreen } from '../MessengerScreen';

export interface BlockedPerson {
  readonly id: string;
  /** Null: the relay has no name any more. */
  readonly displayName: string | null;
  readonly createdAt: string;
}
export interface BlockedPeopleProps {
  /** Null: no answer. */
  readonly loadBlocked: () => Promise<readonly BlockedPerson[] | null>;
  readonly onUnblock: (id: string) => Promise<boolean>;
  readonly masked: boolean;
}

const day = (iso: string): string =>
  new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });

/** A screen of the message settings. */
export function BlockedPeople({
  loadBlocked,
  onUnblock,
  masked,
  onBack,
}: BlockedPeopleProps & { readonly onBack: () => void }): JSX.Element {
  const [people, setPeople] = useState<readonly BlockedPerson[] | 'loading' | null>('loading');
  const [asked, setAsked] = useState<BlockedPerson | null>(null);
  const latest = useRef(loadBlocked);
  useEffect(() => {
    latest.current = loadBlocked;
  }, [loadBlocked]);
  const load = useCallback(async () => {
    setPeople('loading');
    setPeople(await latest.current().catch(() => null));
  }, []);
  useEffect(() => void load(), [load]);

  if (asked !== null) {
    return (
      <Unblock
        key={asked.id}
        name={asked.displayName ?? 'Someone'}
        masked={masked}
        onUnblock={() => onUnblock(asked.id)}
        onBack={() => setAsked(null)}
        onDone={() => {
          setAsked(null);
          void load();
        }}
      />
    );
  }
  return (
    <MessengerScreen
      key="blocked"
      heading="Blocked people"
      status={people === 'loading' ? 'Loading…' : ''}
      actions={[
        { label: 'Back', style: 'primary', onPress: onBack },
        ...(people === null ? [{ label: 'Try again', onPress: () => void load() }] : []),
      ]}
    >
      <Failure isShown={people === null}>{FAILED}</Failure>
      {people === null || people === 'loading' ? null : people.length === 0 ? (
        <p>You haven’t blocked anyone.</p>
      ) : (
        <ul className="df-msg-rows">
          {people.map((person) => {
            const name = person.displayName ?? 'Someone';
            return (
              <li key={person.id} className="df-msg-row">
                <span>
                  <MaskedText text={name} masked={masked} />
                  <small> · {day(person.createdAt)}</small>
                </span>
                <button
                  type="button"
                  className="df-auth-btn df-auth-btn--soft"
                  aria-label={`Unblock ${nameFor(name, masked)}`}
                  onClick={() => setAsked(person)}
                >
                  Unblock
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </MessengerScreen>
  );
}

function Unblock({
  name,
  masked,
  onUnblock,
  onBack,
  onDone,
}: {
  readonly name: string;
  readonly masked: boolean;
  readonly onUnblock: () => Promise<boolean>;
  readonly onBack: () => void;
  readonly onDone: () => void;
}): JSX.Element {
  const { isWorking, hasFailed, attempt } = useAttempt();
  const who = nameFor(name, masked);
  const unblock = async (): Promise<void> => {
    if (await attempt(onUnblock)) onDone();
  };
  return (
    <MessengerScreen
      heading={`Unblock ${who}?`}
      actions={[
        { label: 'Cancel', style: 'primary', isBusy: isWorking, onPress: onBack },
        { label: 'Unblock', isBusy: isWorking, onPress: () => void unblock() },
      ]}
    >
      <p>Unblocking doesn’t make {who} a contact again. For that you need a new invite.</p>
      <Failure isShown={hasFailed} />
    </MessengerScreen>
  );
}
