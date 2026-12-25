import { useCallback, useEffect, useRef, useState } from 'react';
import type { Contact, ContactsApi, Invite } from './contactsApi';

const AGAIN_MS = 30_000;

export interface People {
  /** Null until the first answer. After an outage the last list stays. */
  readonly contacts: readonly Contact[] | null;
  readonly invites: readonly Invite[] | null;
  readonly myName: string | null;
  readonly refresh: () => Promise<readonly Contact[] | null>;
}

/** Asks when the page opens, when it gets the focus, and every 30 seconds while it can be seen. */
export function usePeople(api: ContactsApi): People {
  const [contacts, setContacts] = useState<readonly Contact[] | null>(null);
  const [invites, setInvites] = useState<readonly Invite[] | null>(null);
  const [myName, setMyName] = useState<string | null>(null);
  const latest = useRef(0);

  const refresh = useCallback(async () => {
    latest.current += 1;
    const mine = latest.current;
    const [people, open] = await Promise.all([api.contacts(), api.invites()]);
    if (mine !== latest.current) return people;
    if (people !== null) setContacts(people);
    if (open !== null) setInvites(open);
    return people;
  }, [api]);

  useEffect(() => {
    void api.myName().then(setMyName);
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
  return { contacts, invites, myName, refresh };
}
