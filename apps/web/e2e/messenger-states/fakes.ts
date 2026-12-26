import type {
  ActiveComparison,
  Conversation,
  Delivery,
  OutgoingContent,
  PersonTrust,
  Reaction,
  TimelineBody,
  TimelineItem,
} from '@dayflow/messenger';
import type { AppClient, AppConversations } from '../../src/workspace/messenger/clientHolder';
import type {
  Block,
  Contact,
  ContactsApi,
  Invite,
} from '../../src/workspace/messenger/contacts/contactsApi';
import { createObservable, type Observable } from '../../src/workspace/messenger/observable';
import type { PeopleApi } from '../../src/workspace/messenger/people/peopleApi';
import { coded, fakeContent, fileBody, pause } from './fakeFiles';

/** A package and a relay that live in this page only. They keep to the contract. */

export const ME = '@me:x.test';
const id = (name: string): string => `@${name}:x.test`;
const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
/** Noon, so that "2 h ago" is still today. */
const now = Date.now();
const noon = (daysAgo: number, hour: number, minute: number): number => {
  const date = new Date(now - daysAgo * DAY);
  date.setHours(hour, minute, 0, 0);
  return date.getTime();
};

let made = 0;
const message = (
  from: string,
  body: TimelineBody | string,
  sentAt: number,
  more: Partial<TimelineItem> = {},
): TimelineItem => {
  made += 1;
  return {
    key: `k${made}`,
    eventId: `$e${made}`,
    senderId: from,
    isMine: from === ME,
    sentAt,
    body: typeof body === 'string' ? { kind: 'text', text: body } : body,
    delivery: from === ME ? 'sent' : null,
    replyTo: null,
    isEdited: false,
    readBy: [],
    reactions: [],
    ...more,
  };
};
const MARIA = id('maria');
const BEN = id('ben');
const LEA = id('lea');

const maria = [
  message(MARIA, 'Shall we meet on Saturday?', noon(3, 14, 2)),
  message(ME, 'Yes. When?', noon(3, 14, 10), { readBy: [MARIA] }),
  message(MARIA, 'At eight, by the station.', now - 2 * HOUR),
  message(MARIA, 'Are you coming on Sunday too?', now - 2 * HOUR + 1000),
];
const all = [
  message(BEN, 'Shall we meet on Saturday?', noon(1, 13, 0)),
  message(ME, 'Yes. When?', noon(1, 14, 0), {
    replyTo: { eventId: `$e${made}`, senderId: BEN, text: 'Shall we meet on Saturday?' },
  }),
  message(BEN, 'At nine, not eight', noon(1, 14, 10), {
    isEdited: true,
    reactions: [
      { reaction: 'thumbs_up', userIds: [ME, BEN] },
      { reaction: 'heart', userIds: [BEN] },
    ],
  }),
  message(BEN, 'About that', noon(1, 14, 11), {
    replyTo: { eventId: '$gone', senderId: null, text: null },
  }),
  message(BEN, { kind: 'unreadable' }, noon(1, 14, 12)),
  message(BEN, { kind: 'unprotected' }, noon(1, 14, 13)),
  message(BEN, { kind: 'deleted' }, noon(1, 14, 14)),
  message(BEN, { kind: 'unsupported' }, noon(1, 14, 15)),
  message(ME, { kind: 'deleted' }, noon(1, 14, 16)),
  message(
    BEN,
    '<img src=x onerror="document.title=\'markup\'"> https://example.test/a',
    noon(1, 14, 17),
  ),
  message(ME, 'See you at 8', noon(1, 14, 20), { delivery: 'not_sent', eventId: null }),
  message(ME, 'See you at 8', noon(1, 14, 21), { delivery: 'waiting', eventId: null }),
];
const group = [
  message(LEA, { kind: 'joined', userId: LEA }, noon(2, 9, 0)),
  message(LEA, 'Who has read chapter four?', noon(2, 9, 1)),
  message(ME, 'I have', noon(2, 9, 5), { readBy: [LEA, id('tom'), id('ann')] }),
  message(id('tom'), { kind: 'left', userId: id('tom') }, noon(2, 9, 6)),
  message(LEA, { kind: 'renamed', name: 'Book club' }, noon(2, 9, 7)),
  message(LEA, 'Chapter four is long', now - 5 * HOUR),
];
const long = Array.from({ length: 75 }, (_, i) =>
  message(i % 3 === 0 ? ME : id('dan'), `Message ${i + 1}`, now - (80 - i) * 60_000),
);

const IVY = id('ivy');
const files = [
  message(IVY, fileBody('photo.jpg', 'picture', noon(2, 10, 0)), noon(2, 10, 0)),
  message(
    IVY,
    fileBody('plan.pdf', 'download', noon(2, 10, 1), { text: 'The plan' }),
    noon(2, 10, 1),
  ),
  message(IVY, fileBody('setup.exe', 'download', noon(2, 10, 2), { mayRun: true }), noon(2, 10, 2)),
  message(IVY, fileBody('old.zip', 'download', now - 100 * DAY), now - 100 * DAY),
  message(IVY, fileBody('page.png', 'picture', noon(2, 10, 4)), noon(2, 10, 4)),
  message(IVY, fileBody('damaged.jpg', 'picture', noon(2, 10, 5)), noon(2, 10, 5)),
  message(IVY, fileBody('gone.pdf', 'download', noon(2, 10, 6)), noon(2, 10, 6)),
  message(IVY, fileBody('offline.pdf', 'download', noon(2, 10, 7)), noon(2, 10, 7)),
  message(IVY, fileBody('voice.webm', 'audio', noon(2, 10, 8), { size: 51_200 }), noon(2, 10, 8)),
  message(ME, fileBody('mine.png', 'picture', noon(2, 10, 9), { text: 'Mine' }), noon(2, 10, 9)),
  message(IVY, 'Nice one', noon(2, 10, 10), {
    replyTo: { eventId: `$e${made}`, senderId: ME, text: null, fileName: 'mine.png' },
  }),
].sort((a, b) => a.sentAt - b.sentAt);

const chat = (name: string, items: readonly TimelineItem[], more: Partial<Conversation> = {}) => {
  const last = items.at(-1);
  const members = [ME, id(name)];
  return {
    items,
    chat: {
      roomId: `!${name}:x.test`,
      kind: 'direct',
      name: null,
      creatorId: ME,
      isInvitation: false,
      inviterId: null,
      memberIds: members,
      joinedIds: members,
      invitedIds: [],
      blockedBy: null,
      isWaitingForMe: false,
      hasNew: false,
      firstNewKey: null,
      last:
        last === undefined
          ? null
          : {
              senderId: last.senderId,
              text: last.body.kind === 'text' ? last.body.text : null,
              at: last.sentAt,
            },
      ...more,
    } satisfies Conversation,
  };
};
const inGroup = (...names: readonly string[]) => ({
  kind: 'group' as const,
  memberIds: [ME, ...names.map(id)],
  joinedIds: [ME, ...names.map(id)],
});

const MOCK = [
  chat('hiking', [message(BEN, 'Can you bring the map?', now - DAY - HOUR)], {
    ...inGroup('ben', 'maria', 'tom'),
    name: 'Hiking group',
    isWaitingForMe: true,
  }),
  chat('maria', maria, {
    isWaitingForMe: true,
    hasNew: true,
    firstNewKey: maria[2]?.key ?? null,
  }),
  chat('tom', [message(ME, 'See you then', now - 3 * HOUR)]),
  chat('club', group, { ...inGroup('lea', 'tom', 'ann'), name: 'Book club' }),
];
const INVITED = chat('ann', [], {
  ...inGroup('ann'),
  isInvitation: true,
  inviterId: id('ann'),
});
const MORE = [
  chat('ben', all),
  chat('lea', [message(LEA, 'Good luck!', noon(5, 10, 0))], {
    memberIds: [ME],
    joinedIds: [ME],
    creatorId: LEA,
    blockedBy: 'left_alone',
  }),
  chat('cem', [], { joinedIds: [ME], blockedBy: 'waiting_for_member' }),
  chat('eva', [message(id('eva'), 'Hello', noon(1, 8, 0))], { blockedBy: 'check_contact' }),
  chat('dan', long),
];
const NAMES: Readonly<Record<string, string>> = Object.fromEntries(
  ['Maria', 'Ben', 'Tom', 'Lea', 'Ann', 'Cem', 'Eva', 'Dan', 'Ivy'].map((name) => [
    id(name.toLowerCase()),
    name,
  ]),
);

export interface FakeOptions {
  readonly isEmpty: boolean;
  readonly hasMore: boolean;
  readonly isOffline: boolean;
  /** `send` rejects. */
  readonly refuses: boolean;
  /** A chat with Ivy that holds files. `slow`: transfers take seconds. `breaks`: the first upload fails. */
  readonly files?: 'there' | 'slow' | 'breaks' | undefined;
  /** The package can compare emoji. */
  readonly compares?: boolean;
}

/** `window.fake` lets a test act as the others. */
export interface FakeControls {
  say(name: string, text: string): void;
  wait(name: string): void;
  /** Somebody asks to compare emoji. */
  asks(name: string): void;
  readonly marked: string[];
  readonly opened: string[];
  /** Name, type and whether there is anything in it. */
  readonly sentFiles: string[];
  readonly drafts: Record<string, string>;
}

export function fakeClient(
  options: FakeOptions,
): Pick<AppClient, 'conversations' | 'trust' | 'userId'> & { readonly controls: FakeControls } {
  const source = options.isEmpty
    ? []
    : [
        ...[...MOCK, INVITED, ...(options.hasMore ? MORE : [])],
        ...(options.files === undefined ? [] : [chat('ivy', files)]),
      ];
  const list = createObservable<readonly Conversation[]>(
    source.map((entry) => ({
      ...entry.chat,
      ...(options.isOffline ? { blockedBy: 'offline' as const } : {}),
    })),
  );
  const lines = new Map<string, Observable<readonly TimelineItem[]>>(
    source.map(({ chat: { roomId }, items }) => [roomId, createObservable(items)]),
  );
  const timeline = (roomId: string): Observable<readonly TimelineItem[]> => {
    const known = lines.get(roomId) ?? createObservable<readonly TimelineItem[]>([]);
    lines.set(roomId, known);
    return known;
  };
  const change = (roomId: string, key: string, more: Partial<TimelineItem>): void => {
    const line = timeline(roomId);
    line.set(line.getSnapshot().map((item) => (item.key === key ? { ...item, ...more } : item)));
  };
  const byEvent = (roomId: string, eventId: string): TimelineItem | undefined =>
    timeline(roomId)
      .getSnapshot()
      .find((item) => item.eventId === eventId);
  const setChat = (roomId: string, more: Partial<Conversation>): void =>
    list.set(list.getSnapshot().map((c) => (c.roomId === roomId ? { ...c, ...more } : c)));
  const add = (roomId: string, item: TimelineItem): void => {
    timeline(roomId).set([...timeline(roomId).getSnapshot(), item]);
    const text = 'text' in item.body ? item.body.text : null;
    setChat(roomId, { last: { senderId: item.senderId, text, at: item.sentAt } });
  };
  const marked: string[] = [];
  /** `breaks`: the first upload only. */
  let hasBroken = false;
  /** Names of the files that were asked for. */
  const opened: string[] = [];
  const sentFiles: string[] = [];
  const drafts: Record<string, string> = {};

  const send = async (roomId: string, content: OutgoingContent): Promise<string> => {
    if (options.refuses) throw new Error('refused');
    if (content.kind === 'edit') {
      const target = byEvent(roomId, content.target);
      if (target === undefined) throw new Error('not there');
      change(roomId, target.key, { body: { kind: 'text', text: content.text }, isEdited: true });
      return target.key;
    }
    const quoted = content.replyTo === undefined ? undefined : byEvent(roomId, content.replyTo);
    const delivery: Delivery = options.isOffline ? 'waiting' : 'sending';
    const item = message(ME, content.text, Date.now(), {
      delivery,
      eventId: null,
      replyTo:
        quoted === undefined || content.replyTo === undefined
          ? null
          : {
              eventId: content.replyTo,
              senderId: quoted.senderId,
              text: quoted.body.kind === 'text' ? quoted.body.text : null,
            },
    });
    add(roomId, item);
    setChat(roomId, { isWaitingForMe: false });
    if (!options.isOffline) {
      setTimeout(() => change(roomId, item.key, { delivery: 'sent', eventId: `$${item.key}` }), 50);
    }
    return item.key;
  };
  const react = async (roomId: string, eventId: string, reaction: Reaction): Promise<void> => {
    const item = byEvent(roomId, eventId);
    if (item === undefined) return;
    const users = item.reactions.find((r) => r.reaction === reaction)?.userIds ?? [];
    const next = users.includes(ME) ? users.filter((u) => u !== ME) : [...users, ME];
    const others = item.reactions.filter((r) => r.reaction !== reaction);
    change(roomId, item.key, {
      reactions: next.length === 0 ? others : [...others, { reaction, userIds: next }],
    });
  };
  const readMarks = createObservable(true);
  const drop = async (gone: readonly string[]): Promise<void> => {
    // As the real one: a moment after the question.
    await new Promise((resolve) => setTimeout(resolve, 20));
    list.set(list.getSnapshot().filter((c) => !gone.includes(c.roomId)));
  };
  const conversations: AppConversations = {
    list,
    timeline,
    createDirect: async (userId) => {
      const { chat: added } = chat(userId.slice(1).split(':')[0] ?? '', [], {
        blockedBy: 'waiting_for_member',
      });
      list.set([...list.getSnapshot(), added]);
      return added.roomId;
    },
    join: async (roomId) => setChat(roomId, { isInvitation: false }),
    send,
    sendFile: async (roomId, { file, name, text }, onProgress, stop) => {
      if (options.refuses) throw coded('sending_blocked');
      const step = options.files === 'slow' ? 400 : 5;
      for (const [phase, percent] of [
        ...([
          ['locking', 0],
          ['locking', 100],
          ['sending', 0],
        ] as const),
        ...([
          ['sending', 50],
          ['sending', 100],
        ] as const),
      ]) {
        onProgress(phase, percent);
        await pause(step, stop);
        if (options.files === 'breaks' && percent === 50 && !hasBroken) {
          hasBroken = true;
          throw coded('not_sent');
        }
      }
      const shows = /\.(jpg|png)$/.test(name)
        ? 'picture'
        : file.type.startsWith('audio/')
          ? 'audio'
          : 'download';
      sentFiles.push(`${name} ${file.type} ${file.size > 0 ? 'with sound' : 'empty'}`);
      const body = { ...fileBody(name, shows, Date.now(), { text }), size: file.size };
      const item = message(ME, body, Date.now(), { delivery: 'sending', eventId: null });
      add(roomId, item);
      setTimeout(() => change(roomId, item.key, { delivery: 'sent', eventId: `$${item.key}` }), 50);
      return item.key;
    },
    openFile: async (roomId, eventId, onProgress, stop) => {
      const { body } = byEvent(roomId, eventId) ?? {};
      if (body?.kind !== 'file') throw coded('not_possible');
      opened.push(body.name);
      onProgress(0);
      await pause(options.files === 'slow' ? 1500 : 5, stop);
      onProgress(100);
      return fakeContent(body.name);
    },
    retry: async (key) => {
      for (const [roomId] of lines) change(roomId, key, { delivery: 'sent', eventId: `$${key}` });
    },
    discard: async (key) => {
      for (const line of lines.values()) {
        line.set(line.getSnapshot().filter((item) => item.key !== key));
      }
    },
    react,
    deleteForEveryone: async (roomId, eventId) => {
      const item = byEvent(roomId, eventId);
      if (item !== undefined) change(roomId, item.key, { body: { kind: 'deleted' } });
    },
    showEarlier: async () => 'all',
    markRead: async (roomId) => {
      marked.push(roomId);
      setChat(roomId, { hasNew: false, firstNewKey: null });
    },
    readMarks,
    setReadMarks: async (isOn) => readMarks.set(isOn),
    nothingToAnswer: async (roomId) => setChat(roomId, { isWaitingForMe: false }),
    createGroup: async (name, userIds) => {
      const members = [ME, ...userIds];
      const { chat: added } = chat('new-group', [], {
        ...{ kind: 'group', name, memberIds: members, joinedIds: [ME], invitedIds: userIds },
        blockedBy: 'waiting_for_member',
      });
      list.set([...list.getSnapshot(), added]);
      return added.roomId;
    },
    invite: async () => undefined,
    renameGroup: async (roomId, name) => {
      setChat(roomId, { name });
      add(roomId, message(ME, { kind: 'renamed', name }, Date.now()));
    },
    removeFromGroup: async (roomId, userId) => {
      const others = list.getSnapshot().find((c) => c.roomId === roomId)?.joinedIds ?? [];
      const joinedIds = others.filter((other) => other !== userId);
      setChat(roomId, { joinedIds, memberIds: joinedIds });
    },
    leave: async (roomId) => drop([roomId]),
    hide: drop,
    names: createObservable(NAMES),
    rememberNames: async () => undefined,
    draft: async (roomId) => drafts[roomId] ?? '',
    setDraft: async (roomId, text) => {
      drafts[roomId] = text;
    },
  };
  const trusts = new Map<string, Observable<PersonTrust>>();
  const person = (userId: string): Observable<PersonTrust> => {
    const known = trusts.get(userId);
    if (known !== undefined) return known;
    const isEva = userId === id('eva');
    const added = createObservable<PersonTrust>({
      userId,
      confirmed: false,
      changedAfterConfirmed: isEva,
      changedAt: isEva ? now : null,
      hasUnconfirmedDevice: userId === BEN,
    });
    trusts.set(userId, added);
    return added;
  };
  const comparison = createObservable<ActiveComparison | null>(null);
  const never = async (): Promise<never> => {
    throw new Error('not in this state');
  };
  return {
    userId: ME,
    conversations,
    trust: {
      person,
      sendWithoutChecking: async (userId) =>
        person(userId).set({ ...person(userId).getSnapshot(), changedAfterConfirmed: false }),
      ...(options.compares === true
        ? {
            comparison,
            compareWithPerson: never,
            compareWithDevice: never,
            accept: never,
            same: never,
            different: never,
            stop: async () => comparison.set(null),
          }
        : {}),
    },
    controls: {
      asks: (name) =>
        comparison.set({ id: 'c1', kind: 'incoming', withUserId: id(name), withDeviceId: null }),
      say: (name, text) => add(`!${name}:x.test`, message(id(name), text, Date.now())),
      wait: (name) => setChat(`!${name}:x.test`, { isWaitingForMe: true }),
      ...{ marked, opened, sentFiles, drafts },
    },
  };
}

const contact = (name: string, more: Partial<Contact> = {}): Contact => ({
  id: `c-${name}`,
  status: 'accepted',
  isMineToAnswer: false,
  displayName: name,
  userId: id(name.toLowerCase()),
  updatedAt: '2026-12-23T10:00:00.000Z',
  ...more,
});
const ASKING = { status: 'requested', userId: null } as const;
const FAR = '2026-12-26T14:30:00.000Z';

/** `answer`: what redeeming and making an invite end with. */
export const fakePeople = (): PeopleApi => ({
  list: async () => ({ isNoticeNeeded: false, people: [] }),
  join: async () => true,
  leave: async () => true,
  request: async () => true,
});

export function fakeContacts(
  isEmpty: boolean,
  answer: 'yes' | 'refused' | 'failed' = 'yes',
): ContactsApi {
  let contacts: readonly Contact[] = isEmpty
    ? []
    : [
        contact('Ben', { ...ASKING, isMineToAnswer: true }),
        contact('Dan', { ...ASKING, isMineToAnswer: true }),
        contact('Tom', ASKING),
        contact('Maria'),
        contact('Cem'),
      ];
  let invites: readonly Invite[] = isEmpty ? [] : [{ id: 'i1', kind: 'link', expiresAt: FAR }];
  let blocked: readonly Block[] = [];
  const drop = async (gone: string): Promise<boolean> => {
    contacts = contacts.filter((c) => c.id !== gone);
    invites = invites.filter((i) => i.id !== gone);
    return true;
  };
  return {
    contacts: async () => contacts,
    invites: async () => invites,
    myName: async () => 'Sam',
    makeInvite: async (kind) => {
      if (answer !== 'yes') return { kind: answer };
      const invite: Invite = { id: `i-${kind}`, kind, expiresAt: FAR };
      invites = [...invites, invite];
      return { kind: 'made', invite, token: kind === 'code' ? '7K2QF-M9XR4' : 'x'.repeat(43) };
    },
    cancelInvite: drop,
    redeem: async (token) => {
      document.title = token;
      if (answer !== 'yes') return { kind: answer };
      contacts = [...contacts, contact('Eva', ASKING)];
      return { kind: 'sent', contactId: 'c-Eva' };
    },
    accept: async (gone) => {
      contacts = contacts.map((c) => (c.id === gone ? contact(c.displayName) : c));
      return true;
    },
    decline: drop,
    remove: drop,
    blocks: async () => blocked,
    block: async (target) => {
      const isTarget = (c: Contact): boolean =>
        'userId' in target ? c.userId === target.userId : c.id === target.contactId;
      // As the relay does it: no name for a block by user ID, not even of a contact.
      const displayName =
        'userId' in target ? null : (contacts.find(isTarget)?.displayName ?? null);
      contacts = contacts.filter((c) => !isTarget(c));
      const userId = 'userId' in target ? target.userId : null;
      blocked = [...blocked, { id: 'b1', displayName, userId, createdAt: FAR }];
      return true;
    },
    unblock: async (gone) => {
      blocked = blocked.filter((b) => b.id !== gone);
      return true;
    },
    sendReport: async () => 'sent',
  };
}
