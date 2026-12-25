import type { Conversation } from '@dayflow/messenger';
import { type JSX, useState } from 'react';
import {
  GroupDetailsDialog,
  GroupInvitationDialog,
  NewGroupDialog,
} from '../../../src/workspace/messenger/groups/GroupDialogs';
import { LeaveDialog } from '../../../src/workspace/messenger/groups/LeaveDialog';
import type { Person } from '../../../src/workspace/messenger/MessageDialog';

/** M5. `?refused=1` lets everything fail; what a dialog asks for is written below it. */

const query = new URLSearchParams(location.search);
const masked = query.get('masked') === '1';
const NAMES: Readonly<Record<string, string>> = {
  ...{ ann: 'Ann', ben: 'Ben', lea: 'Lea', tom: 'Tom' },
  maria: 'Maria-Magdalena Wolfeschlegelsteinhausenberger',
};
const nameOf = (id: string): string | null => NAMES[id] ?? null;
const people = (...ids: string[]): readonly Person[] =>
  ids.map((userId) => ({ userId, name: NAMES[userId] ?? userId }));

type Act = (what: string) => Promise<boolean>;
type Dialog = (close: () => void, act: Act) => JSX.Element;
function Shown({ dialog }: { readonly dialog: Dialog }): JSX.Element {
  const [isOpen, setIsOpen] = useState(true);
  const [asked, setAsked] = useState<readonly string[]>([]);
  const act: Act = async (what) => {
    setAsked((all) => [...all, what]);
    return !query.has('refused');
  };
  return (
    <main>
      <h1>Messenger states</h1>
      <p>{isOpen ? 'Open' : 'Closed'}</p>
      <output data-asked>{asked.join('; ')}</output>
      {isOpen ? dialog(() => setIsOpen(false), act) : null}
    </main>
  );
}
const shown = (dialog: Dialog) => () => <Shown dialog={dialog} />;

const GROUP: Conversation = {
  ...{ roomId: '!g', kind: 'group', name: 'Hiking group', creatorId: 'ann', isInvitation: false },
  ...{ inviterId: null, memberIds: ['ann', 'ben', 'lea', 'me', 'tom', 'x'] },
  ...{ joinedIds: ['ann', 'ben', 'lea', 'me'], invitedIds: ['tom', 'x'], blockedBy: null },
  ...{ isWaitingForMe: false, hasNew: false, firstNewKey: null, last: null },
};
const details = (over: Partial<Conversation> = {}) =>
  shown((close, act) => (
    <GroupDetailsDialog
      {...{ masked, nameOf }}
      chat={{ ...GROUP, ...over }}
      title="Hiking group"
      me="me"
      contacts={people('ann', 'ben', 'tom', 'maria')}
      onInvite={(id) => act(`invite ${id}`)}
      onRename={async (name) => {
        if (!(await act(`rename ${name}`))) throw new Error('refused');
      }}
      onRemove={(id) => act(`remove ${id}`)}
      onWrite={(id) => void act(`write ${id}`)}
      canReport={(id) => id === 'ben'}
      onReport={(id) => void act(`report ${id}`)}
      onBlock={(id) => void act(`block ${id}`)}
      onLeave={() => void act('leave')}
      onClose={close}
    />
  ));

const closeAfter = async (result: Promise<boolean>, close: () => void): Promise<boolean> => {
  const hasWorked = await result;
  if (hasWorked) close();
  return hasWorked;
};

export const STATES: Readonly<Record<string, () => JSX.Element>> = {
  'M5-new': shown((close, act) => (
    <NewGroupDialog
      masked={masked}
      contacts={people('ben', 'maria', 'tom')}
      onCreate={(name, ids) => closeAfter(act(`create ${name}: ${ids.join(', ')}`), close)}
      onClose={close}
    />
  )),
  'M5-invited': shown((close, act) => (
    <GroupInvitationDialog
      masked={masked}
      inviterName="Ann"
      myName="Sam"
      onJoin={() => closeAfter(act('join'), close)}
      onDecline={() => closeAfter(act('decline'), close)}
      onClose={close}
    />
  )),
  'M5-details': details(),
  'M5-details-mine': details({ creatorId: 'me' }),
  'M5-details-maker-left': details({
    joinedIds: ['lea', 'me'],
    invitedIds: [],
    memberIds: ['lea', 'me'],
  }),
  'M5-leave': shown((close, act) => (
    <LeaveDialog
      masked={masked}
      chat={{ kind: 'group', name: 'Hiking group', isMadeByMe: true }}
      onLeave={() => act('leave')}
      onLeft={close}
      onClose={close}
    />
  )),
  'M5-leave-two': shown((close, act) => (
    <LeaveDialog
      masked={masked}
      chat={{ kind: 'direct', name: 'Maria', isContact: true }}
      onLeave={() => act('leave')}
      onLeft={close}
      onClose={close}
    />
  )),
};
