import type { TimelineItem } from '@dayflow/messenger';
import { type JSX, useEffect, useState } from 'react';
import type { SentReport } from '../../../src/workspace/messenger/contacts/contactsApi';
import { MessageSettings } from '../../../src/workspace/messenger/MessageSettings';
import { BlockDialog } from '../../../src/workspace/messenger/safety/BlockDialog';
import { RemoveContactDialog } from '../../../src/workspace/messenger/safety/RemoveContactDialog';
import { ReportDialog } from '../../../src/workspace/messenger/safety/ReportDialog';
import type { SharedChat } from '../../../src/workspace/messenger/safety/sharedChats';

/**
 * M6. `?refused=1` lets everything fail, `?offline=1` says why, `?answer=` is what a report gets. The
 * event `deleted` lets the other person delete the message that is being reported.
 */

const query = new URLSearchParams(location.search);
const masked = query.get('masked') === '1';
const isOffline = query.has('offline');
const wait = () => new Promise((resolve) => setTimeout(resolve, 50));

const chat = (roomId: string, name: string, people: number | null): SharedChat => ({
  ...{ roomId, name, people },
  isOnlyUs: people === null,
});
const FEW = [
  chat('!1', 'Ben', null),
  chat('!2', 'Hiking group', 5),
  chat('!3', 'Book club for people who read very_long_words_without_any_space_in_them', 12),
];
const MANY = [...FEW, ...[4, 5, 6, 7, 8, 9].map((n) => chat(`!${n}`, `Group ${n}`, n))];

const at = (minute: number): number => Date.UTC(2026, 11, 24, 14, minute);
const event = (n: number): string => `$${String(n).padStart(43, 'a')}`;
const item = (
  n: number,
  senderId: string,
  text: string,
  over: Partial<TimelineItem> = {},
): TimelineItem => ({
  ...{ key: `k${n}`, eventId: event(n), senderId, isMine: senderId === 'me', sentAt: at(n) },
  ...{ body: { kind: 'text', text }, delivery: senderId === 'me' ? 'sent' : null },
  ...{ replyTo: null, isEdited: false, readBy: [], reactions: [], ...over },
});
const LATER = [
  item(20, 'ben', 'Hello again'),
  item(21, 'me', 'Hello'),
  item(22, 'ben', 'Give me your address or I’ll find it myself.'),
  item(23, 'me', 'Stop writing to me.'),
  item(24, 'ben', 'You’ll regret it. '.repeat(600)),
  item(25, 'me', 'Not sent', { eventId: null, delivery: 'waiting' }),
  item(26, 'ben', '', { body: { kind: 'unreadable' } }),
];
const EARLIER = Array.from({ length: 12 }, (_, n) => item(n, 'ben', `Earlier ${n}`));

interface Course {
  readonly close: () => void;
  readonly note: (what: string) => void;
  readonly act: (what: string) => Promise<boolean>;
}
type Inside = (course: Course) => JSX.Element;
function Shown({ Inside }: { readonly Inside: Inside }): JSX.Element {
  const [isOpen, setIsOpen] = useState(true);
  const [asked, setAsked] = useState<readonly string[]>([]);
  const note = (what: string): void => setAsked((all) => [...all, what]);
  const act = async (what: string): Promise<boolean> => {
    await wait();
    note(what);
    return !query.has('refused');
  };
  return (
    <main>
      <h1>Messenger states</h1>
      <p>{isOpen ? 'Open' : 'Closed'}</p>
      <output data-asked>{asked.join('; ')}</output>
      {isOpen ? <Inside {...{ note, act }} close={() => setIsOpen(false)} /> : null}
    </main>
  );
}
const shown = (Inside: Inside) => () => <Shown Inside={Inside} />;

function useReport({ note }: Course) {
  const [items, setItems] = useState<readonly TimelineItem[]>(LATER);
  useEffect(() => {
    const remove = (): void =>
      setItems((all) =>
        all.map((i) => (i.sentAt === at(22) ? { ...i, body: { kind: 'deleted' } } : i)),
      );
    window.addEventListener('deleted', remove);
    return () => window.removeEventListener('deleted', remove);
  }, []);
  return {
    ...{ me: 'me', items, isOffline, masked, openedEventId: event(22) },
    person: { userId: 'ben', name: 'Ben' },
    nameOf: () => 'Ben',
    onEarlier: async () => {
      setItems((all) => (all.length > LATER.length ? all : [...EARLIER, ...all]));
      return 'all' as const;
    },
    onSend: async (bytes: Uint8Array): Promise<SentReport> => {
      await wait();
      note(new TextDecoder().decode(bytes));
      return (query.get('answer') ?? 'sent') as SentReport;
    },
  };
}

function Block({
  chats,
  ...course
}: Course & { readonly chats: readonly SharedChat[] | null }): JSX.Element {
  const report = useReport(course);
  return (
    <BlockDialog
      name="Ben"
      {...{ chats, isOffline, masked, report }}
      onBlock={() => course.act('block')}
      onHide={async (ids) => course.note(`hide ${ids.join(',')}`)}
      onClose={course.close}
    />
  );
}
const block = (chats: readonly SharedChat[] | null) =>
  shown((course) => <Block {...course} chats={chats} />);

export const STATES: Readonly<Record<string, () => JSX.Element>> = {
  'M6-block': block(FEW),
  'M6-block-many': block(MANY),
  'M6-block-none': block([]),
  'M6-block-unknown': block(null),
  'M6-remove': shown(({ act, note, close }) => (
    <RemoveContactDialog
      name="Tom"
      {...{ isOffline, masked }}
      chats={FEW}
      onRemove={() => act('remove')}
      onRemoved={() => {
        note('removed');
        close();
      }}
      onClose={close}
    />
  )),
  'M6-report': shown(function Report(course) {
    const report = useReport(course);
    return <ReportDialog {...report} onBlock={() => course.note('block')} onClose={course.close} />;
  }),
  'M6-settings': shown(function Settings({ act, close }) {
    const [readMarks, setReadMarks] = useState(true);
    const [blocked, setBlocked] = useState([
      { id: 'b1', displayName: 'Ben', createdAt: '2026-12-24T14:02:00.000Z' },
      { id: 'b2', displayName: null, createdAt: '2026-11-02T08:00:00.000Z' },
    ]);
    return (
      <MessageSettings
        {...{ masked, readMarks }}
        onReadMarks={async (isOn) => {
          const hasWorked = await act(`read marks ${isOn}`);
          if (hasWorked) setReadMarks(isOn);
          return hasWorked;
        }}
        myName="Sam"
        onDevices={null}
        onSave={async () => 0}
        loadBlocked={async () => (query.has('refused') ? null : blocked)}
        onUnblock={async (id) => {
          setBlocked((all) => all.filter((b) => b.id !== id));
          return act(`unblock ${id}`);
        }}
        onClose={close}
      />
    );
  }),
};
