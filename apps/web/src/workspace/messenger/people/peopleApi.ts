import type { RelayClient } from '../../api/relayClient';
import { asking, field } from '../messengerApi';

/** The People list. An answer that does not look as agreed counts as none. */

export interface PersonContact {
  readonly id: string;
  readonly status: 'requested' | 'accepted';
  readonly isMineToAnswer: boolean;
  /** Null until both have agreed. */
  readonly userId: string | null;
}
export interface ListedPerson {
  readonly id: string;
  readonly displayName: string;
  readonly isOnline: boolean;
  readonly contact: PersonContact | null;
}
export interface PeopleAnswer {
  /** Nobody is shown, and this person is not listed, until they have seen the notice. */
  readonly isNoticeNeeded: boolean;
  /** Online first, as the relay sorted them. */
  readonly people: readonly ListedPerson[];
}

export interface PeopleApi {
  /** Null: no answer. `off`: the list is not for this account, such as for someone under 18. */
  list(): Promise<PeopleAnswer | 'off' | null>;
  /** After the notice: list me. */
  join(): Promise<boolean>;
  /** Unlist me: nobody sees my name here or whether I am online. */
  leave(): Promise<boolean>;
  request(personId: string): Promise<boolean>;
}

const BASE = '/v1/messenger/people';

function isContact(value: unknown): value is PersonContact {
  const status = field(value, 'status');
  const userId = field(value, 'userId');
  return (
    typeof field(value, 'id') === 'string' &&
    (status === 'requested' || status === 'accepted') &&
    typeof field(value, 'isMineToAnswer') === 'boolean' &&
    (userId === null || typeof userId === 'string')
  );
}
function isPerson(value: unknown): value is ListedPerson {
  const contact = field(value, 'contact');
  return (
    typeof field(value, 'id') === 'string' &&
    typeof field(value, 'displayName') === 'string' &&
    typeof field(value, 'isOnline') === 'boolean' &&
    (contact === null || isContact(contact))
  );
}

export function createPeopleApi(client: RelayClient): PeopleApi {
  const ask = asking(client);
  return {
    list: async () => {
      const answer = await ask(BASE);
      if (answer?.status === 403) return 'off';
      const isNoticeNeeded = field(answer?.body, 'isNoticeNeeded');
      const people = field(answer?.body, 'people');
      if (answer?.status !== 200 || typeof isNoticeNeeded !== 'boolean') return null;
      return Array.isArray(people) && people.every(isPerson) ? { isNoticeNeeded, people } : null;
    },
    join: async () => (await ask(`${BASE}/listing`, { method: 'POST' }))?.status === 200,
    leave: async () => (await ask(`${BASE}/listing`, { method: 'DELETE' }))?.status === 200,
    request: async (personId) =>
      (await ask(`${BASE}/requests`, { method: 'POST', body: { personId } }))?.status === 200,
  };
}
