import { type JSX, useState } from 'react';
import { ChatsPage } from '../../../src/workspace/messenger/ChatsPage';
import { type FakeControls, fakeClient, fakeContacts, fakePeople } from '../fakes';

/** M3: the chat with Ivy holds files. The query says more: `masked`, `files=slow`, `files=breaks`. */

const ask = new URLSearchParams(location.search);
const kind = ask.get('files');

function Files(): JSX.Element {
  const [client] = useState(() => {
    const fake = fakeClient({
      ...{ isEmpty: false, hasMore: false, isOffline: false, refuses: false },
      files: kind === 'slow' || kind === 'breaks' ? kind : 'there',
    });
    (window as unknown as { fake: FakeControls }).fake = fake.controls;
    return fake;
  });
  const [api] = useState(() => fakeContacts(false, 'yes'));
  return (
    <main style={{ padding: 'min(16px, 2vw)' }}>
      <h1 className="df-visually-hidden">Messenger states</h1>
      <ChatsPage
        scope="states"
        client={client}
        api={api}
        peopleApi={fakePeople()}
        masked={ask.has('masked')}
      />
    </main>
  );
}

export const STATES: Readonly<Record<string, () => JSX.Element>> = { M3: Files };
