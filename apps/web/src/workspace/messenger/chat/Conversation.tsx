import type { Conversation as Chat, OutgoingContent, TimelineItem } from '@dayflow/messenger';
import {
  Fragment,
  type JSX,
  type KeyboardEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { MaskedText } from '../../privacy/MaskedText';
import { Dialog } from '../../ui/Dialog';
import { Icon } from '../../ui/Icon';
import { ActionMenu, type MenuEntry } from '../ActionMenu';
import { ChangedContactQuestion } from '../ChangedContactQuestion';
import { CallButtons } from '../calls/CallButtons';
import { mutedChats, setMuted } from '../calls/callStore';
import type { AppConversations, AppTrust } from '../clientHolder';
import { FAILED } from '../contacts/InviteDialogs';
import { CANNOT_WRITE, cannotWrite } from '../groups/groupModel';
import { MessengerScreen } from '../MessengerScreen';
import { TrustNotice } from '../TrustNotice';
import { Composer } from './Composer';
import {
  actionsFor,
  arrivedAfter,
  earlierKey,
  firstShown,
  isLine,
  lastRead,
  type MessageAction,
  partnerOf,
  place,
  REACTIONS,
  shownFrom,
  titleOf,
} from './chatModel';
import { FileDraft } from './files/FileDraft';
import { deleteNote, fileLabel } from './files/fileText';
import { useFileDraft } from './files/useFileDraft';
import { useVoice, VoiceRecording } from './files/VoiceNote';
import { discardLabel, MessageItem } from './MessageItem';
import { useComposer } from './useComposer';
import { useMessageScroll } from './useMessageScroll';
import { useRovingFocus } from './useRovingFocus';

/** A missing one hides its entry. */
export interface MessageActions {
  readonly onReport?: (item: TimelineItem) => void;
  /** Whoever wrote this message. */
  readonly onBlock?: (item: TimelineItem) => void;
  readonly onLeave?: () => void;
  /** The person in a chat of two, the people in a group. */
  readonly onPeople?: () => void;
  /** Alerts for this chat. Missing: not offered. */
  readonly onAlerts?: () => void;
  readonly isAlerting?: boolean;
  readonly onCompare?: (userId: string) => void;
}

export interface ConversationProps {
  readonly chat: Chat;
  readonly conversations: AppConversations;
  readonly trust: AppTrust;
  readonly me: string;
  readonly nameOf: (userId: string) => string;
  /** Accepted contacts. Null while they are not known. */
  readonly contactIds: ReadonlySet<string> | null;
  readonly masked: boolean;
  readonly actions: MessageActions;
  /** Back to the list, on every screen width. */
  readonly onBack: () => void;
}

const useTrust = (trust: AppTrust, userId: string) => {
  const person = useMemo(() => trust.person(userId), [trust, userId]);
  return useSyncExternalStore(person.subscribe, person.getSnapshot);
};
const REACTION_NAMES = Object.entries(REACTIONS) as [keyof typeof REACTIONS, string][];

/** One chat. Give it the room's ID as its `key`, because everything here belongs to one opening. */
export function Conversation(props: ConversationProps): JSX.Element {
  const { chat, conversations, trust, me, nameOf, contactIds, masked, actions, onBack } = props;
  const { roomId, blockedBy } = chat;
  const isGroup = chat.kind === 'group';
  const title = titleOf(chat, me, nameOf);
  const timeline = useMemo(() => conversations.timeline(roomId), [conversations, roomId]);
  const items = useSyncExternalStore(timeline.subscribe, timeline.getSnapshot);

  // The "New" line stays where it was at the opening, until the chat is closed.
  const [newKey] = useState(chat.firstNewKey);
  const [fromKey, setFromKey] = useState(() => firstShown(items, newKey));
  const isLoaded = items.length > 0;
  useEffect(() => {
    // Only the first messages decide, or the older ones would go away one by one.
    if (isLoaded) setFromKey((known) => known ?? firstShown(timeline.getSnapshot(), newKey));
  }, [isLoaded, timeline, newKey]);
  const shown = useMemo(() => shownFrom(items, fromKey), [items, fromKey]);

  const box = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const [hasAll, setHasAll] = useState(false);
  const [status, setStatus] = useState('');
  const [deleting, setDeleting] = useState<TimelineItem | null>(null);
  const [unchecked, setUnchecked] = useState<{
    readonly userId: string;
    /** `file`: the chosen file with the text in the field. */
    readonly content: OutgoingContent | 'file';
  } | null>(null);
  const composer = useComposer(conversations, roomId, field);
  const fileDraft = useFileDraft(conversations, roomId);
  const voice = useVoice((file) => {
    fileDraft.choose(file);
    // "Stop recording" is gone, and Enter sends from here.
    field.current?.focus();
  });
  const cancelVoice = voice?.cancel;
  useEffect(() => {
    // Under the curtain nothing shows that the microphone is on, so it is not.
    if (masked) cancelVoice?.();
  }, [masked, cancelVoice]);

  // ---- Reading ----

  const markRead = useCallback((): void => {
    if (document.visibilityState !== 'visible' || !document.hasFocus()) return;
    void conversations.markRead(roomId).catch(() => undefined);
  }, [conversations, roomId]);
  const scroll = useMessageScroll(box, shown, newKey, markRead);
  const { isAtEnd } = scroll;
  const atEnd = useRef(isAtEnd);
  atEnd.current = isAtEnd;
  useEffect(() => {
    const look = (): void => {
      if (atEnd.current()) markRead();
    };
    window.addEventListener('focus', look);
    document.addEventListener('visibilitychange', look);
    return () => {
      window.removeEventListener('focus', look);
      document.removeEventListener('visibilitychange', look);
    };
  }, [markRead]);

  const { news, alert } = useAnnouncements(items, nameOf, masked);
  const keys = shown.map(({ key }) => key);
  const roving = useRovingFocus(box, keys, keys.at(-1) ?? null);

  const showEarlier = async (): Promise<void> => {
    const index = items.findIndex(({ key }) => key === fromKey);
    if (index > 0) return setFromKey(earlierKey(items, fromKey));
    setStatus('');
    try {
      const rest = await conversations.showEarlier(roomId);
      if (rest === 'all') {
        setHasAll(true);
        roving.focus(keys[0] ?? '');
      }
      setFromKey((key) => earlierKey(timeline.getSnapshot(), key));
    } catch {
      setStatus(FAILED);
    }
  };
  const goTo = (eventId: string): void => {
    const target = items.find((item) => item.eventId === eventId);
    if (target === undefined) {
      setStatus('The earlier message isn’t available');
      return;
    }
    if (!keys.includes(target.key)) setFromKey(target.key);
    setTimeout(() => {
      const element = [...(box.current?.querySelectorAll<HTMLElement>('[data-roving]') ?? [])].find(
        (el) => el.dataset['roving'] === target.key,
      );
      element?.scrollIntoView({ block: 'center' });
      element?.focus({ preventScroll: true });
    }, 0);
  };

  // ---- Writing ----

  const partner = partnerOf(chat, me);
  const isOver = blockedBy === 'left_alone' || cannotWrite(chat, me, contactIds);
  const isOff = blockedBy === 'signing_out' || isOwnProblem(blockedBy);
  const canWrite = !isOver && !isOff && !chat.isInvitation;
  /** C1: someone who was compared once and has another identity now. */
  const changed = (): string | null =>
    chat.memberIds.find(
      (id) => id !== me && trust.person(id).getSnapshot().changedAfterConfirmed,
    ) ?? null;
  const sendFile = async (): Promise<void> => {
    const answered = composer.replyTo?.eventId ?? null;
    // The text leaves the field only once the file is on its way with it.
    if (await fileDraft.send(composer.text.trim(), answered)) await composer.clear();
  };
  const send = (content: OutgoingContent | 'file'): void => {
    const userId = changed();
    if (userId !== null) setUnchecked({ userId, content });
    else void (content === 'file' ? sendFile() : composer.send(content));
  };
  const submit = (): void => {
    if (fileDraft.isUploading) return;
    const content = fileDraft.file !== null && !composer.isEditing ? 'file' : composer.content();
    if (content !== null) send(content);
  };
  const sendAnyway = async (userId: string, content: OutgoingContent | 'file'): Promise<void> => {
    setUnchecked(null);
    try {
      await trust.sendWithoutChecking(userId);
    } catch {
      return setStatus(FAILED);
    }
    send(content);
  };
  const attempt = (work: Promise<unknown>): void => {
    setStatus('');
    void work.catch(() => setStatus(FAILED));
  };

  // ---- Menus ----

  const entryOf = (item: TimelineItem, action: MessageAction): readonly MenuEntry[] => {
    const { eventId, body } = item;
    const who = masked ? 'this person' : nameOf(item.senderId);
    const one = (label: string, act: (() => void) | undefined): readonly MenuEntry[] =>
      act === undefined ? [] : [{ label, onSelect: act }];
    switch (action) {
      case 'try_again':
        return one('Try again', () => attempt(conversations.retry(item.key)));
      case 'discard':
        return one(discardLabel(item), () => attempt(conversations.discard(item.key)));
      case 'reply':
        return one('Reply', () => composer.reply(item));
      case 'react':
        return [
          {
            label: 'React',
            onSelect: null,
            next: REACTION_NAMES.map(([reaction, label]) => ({
              label,
              onSelect: () => attempt(conversations.react(roomId, eventId ?? '', reaction)),
            })),
          },
        ];
      case 'copy':
        return body.kind !== 'text' || masked
          ? []
          : one('Copy text', () => {
              void navigator.clipboard.writeText(body.text).then(
                () => setStatus('Copied.'),
                () => setStatus(FAILED),
              );
            });
      case 'edit':
        return body.kind !== 'text' || eventId === null || masked
          ? []
          : one('Edit', () => composer.edit(eventId, body.text));
      case 'delete':
        return one('Delete', () => setDeleting(item));
      case 'report':
        return one('Report', actions.onReport && (() => actions.onReport?.(item)));
      case 'block':
        return one(`Block ${who}`, actions.onBlock && (() => actions.onBlock?.(item)));
      case 'leave':
        return one('Leave this chat', actions.onLeave);
      case 'people':
        return one('Report or block…', actions.onPeople);
    }
  };
  const entriesOf = (item: TimelineItem): readonly MenuEntry[] => {
    if (isLine(item)) return [];
    const [first, waysOut] = actionsFor(item, canWrite);
    const above = first.flatMap((action) => entryOf(item, action));
    const below = waysOut.flatMap((action) => entryOf(item, action));
    return [
      ...above,
      ...below.map((entry, index) =>
        index === 0 && above.length > 0 ? { ...entry, isApart: true } : entry,
      ),
    ];
  };
  const [isSilent, setIsSilent] = useState(() => mutedChats().includes(roomId));
  const chatEntries: readonly MenuEntry[] = [
    {
      label: isSilent ? 'Ring for calls from this chat' : 'Don’t ring for calls from this chat',
      onSelect: () => {
        setMuted(roomId, !isSilent);
        setIsSilent(!isSilent);
      },
    },
    ...(chat.isWaitingForMe
      ? [
          {
            label: 'Nothing to answer',
            onSelect: () => attempt(conversations.nothingToAnswer(roomId)),
          },
        ]
      : []),
    ...(actions.onPeople === undefined
      ? []
      : [{ label: isGroup ? 'People' : 'Report or block…', onSelect: actions.onPeople }]),
    ...(actions.onAlerts === undefined
      ? []
      : [
          {
            label: actions.isAlerting ? 'Stop alerts for this chat' : 'Alert me for this chat',
            onSelect: actions.onAlerts,
          },
        ]),
    ...(actions.onLeave === undefined
      ? []
      : [{ label: 'Leave this chat', onSelect: actions.onLeave }]),
  ];

  // ---- The page ----

  useEffect(() => {
    // On a phone the keyboard would cover the messages.
    const isTouch = window.matchMedia('(hover: none) and (pointer: coarse)').matches;
    (isTouch ? heading.current : (field.current ?? heading.current))?.focus({
      preventScroll: true,
    });
  }, []);
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing) return;
    // React also brings the keys of this chat's dialogs here.
    const dialogOf = (el: EventTarget): Element | null =>
      el instanceof Element ? el.closest('dialog') : null;
    if (dialogOf(event.target) !== dialogOf(event.currentTarget)) return;
    event.preventDefault();
    onBack();
  };
  const placed = useMemo(() => place(shown, newKey, Date.now()), [shown, newKey]);
  const read = lastRead(items);
  const { replyTo } = composer;
  const who = (userId: string): JSX.Element =>
    userId === me ? <>You</> : <MaskedText text={nameOf(userId)} masked={masked} />;

  return (
    <section
      className="df-chat"
      aria-label={masked ? 'Chat' : `Chat with ${title}`}
      onKeyDown={onKeyDown}
    >
      <header className="df-chat__head">
        <button
          type="button"
          className="df-msg-more df-chat__back"
          aria-label="Back to chats"
          onClick={onBack}
        >
          <Icon name="arrow-left" size={16} />
        </button>
        <h2 ref={heading} tabIndex={-1}>
          <MaskedText text={title} masked={masked} />
        </h2>
        {isOver || chat.isInvitation ? null : <CallButtons roomId={roomId} />}
        <ActionMenu
          name={masked ? 'Actions for this chat' : `Actions for the chat with ${title}`}
          title={<MaskedText text={title} masked={masked} />}
          entries={chatEntries}
        />
      </header>
      {partner === null || isGroup || isOver ? null : (
        <PartnerNotice trust={trust} userId={partner} name={title} masked={masked} />
      )}
      {blockedBy === 'offline' ? (
        <p className="df-chat__banner">
          You’re offline. You can read and write. Messages are sent when you’re connected again.
        </p>
      ) : null}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: arrow keys move between its entries. */}
      <div
        ref={box}
        className="df-chat__messages"
        onScroll={scroll.onScroll}
        onKeyDown={roving.onKeyDown}
        onFocus={roving.onFocus}
      >
        {hasAll || !isLoaded ? null : (
          <button
            type="button"
            className="df-auth-btn df-auth-btn--soft df-chat__earlier"
            onClick={() => void showEarlier()}
          >
            Show earlier messages
          </button>
        )}
        {isLoaded ? null : (
          <p className="df-chat__empty">
            {isGroup ? (
              'Only people in the group can read what you write here.'
            ) : (
              <>
                Only you and <MaskedText text={title} masked={masked} /> can read what you write
                here.
              </>
            )}
          </p>
        )}
        {placed.map((entry) => (
          <Fragment key={entry.item.key}>
            {entry.day === null ? null : <h3 className="df-chat__day">{entry.day}</h3>}
            {entry.isFirstNew ? <h3 className="df-chat__new">New</h3> : null}
            <MessageItem
              placed={entry}
              isGroup={isGroup}
              nameOf={nameOf}
              me={me}
              masked={masked}
              isCurrent={roving.current === entry.item.key}
              showsRead={entry.item.key === read?.key}
              entries={entriesOf(entry.item)}
              canReact={canWrite && entry.item.eventId !== null}
              onReact={(reaction) =>
                attempt(conversations.react(roomId, entry.item.eventId ?? '', reaction))
              }
              onTryAgain={() => attempt(conversations.retry(entry.item.key))}
              onDiscard={() => attempt(conversations.discard(entry.item.key))}
              onQuote={goTo}
              onOpenFile={(onProgress, stop) =>
                conversations.openFile(roomId, entry.item.eventId ?? '', onProgress, stop)
              }
            />
          </Fragment>
        ))}
      </div>
      <p role="status" className="df-visually-hidden">
        {news}
      </p>
      <p role="alert" className="df-visually-hidden">
        {alert}
      </p>
      <footer className="df-chat__foot">
        {scroll.hasBelow ? (
          <button
            type="button"
            className="df-auth-btn df-auth-btn--soft df-chat__below"
            onClick={() => {
              scroll.toEnd();
              roving.focus(keys.at(-1) ?? '');
            }}
          >
            New messages below
          </button>
        ) : null}
        <p role="status" className="df-chat__status">
          {status}
        </p>
        <Hint chat={chat} isOver={isOver} name={<MaskedText text={title} masked={masked} />} />
        {isOver || chat.isInvitation ? null : (
          <>
            <Composer
              label={composer.isEditing ? 'Your message' : masked ? 'Write' : `Write to ${title}`}
              text={composer.text}
              onText={composer.type}
              isEditing={composer.isEditing}
              isOff={isOff}
              isBusy={composer.isBusy || fileDraft.isUploading}
              masked={masked}
              field={field}
              attach={{
                draft: (
                  <>
                    {voice === null ? null : <VoiceRecording voice={voice} />}
                    <FileDraft draft={fileDraft} masked={masked} />
                  </>
                ),
                hasFile: fileDraft.file !== null,
                onFile: fileDraft.choose,
                ...(voice === null ? {} : { voice: { isOn: voice.isOn, onRecord: voice.start } }),
              }}
              onSend={submit}
              onCancel={composer.cancel}
              about={
                composer.isEditing ? (
                  <p className="df-chat__about">Editing your message</p>
                ) : replyTo === null ? null : (
                  <div className="df-chat__about">
                    <p>
                      Reply to {who(replyTo.senderId)}:{' '}
                      {replyTo.body.kind === 'text' ? replyTo.body.text : ''}
                      {replyTo.body.kind === 'file' ? replyTo.body.name : ''}
                    </p>
                    <button
                      type="button"
                      className="df-msg-more"
                      aria-label="Don’t reply to this message"
                      onClick={composer.cancel}
                    >
                      <Icon name="x" size={16} />
                    </button>
                  </div>
                )
              }
            />
            {composer.hasFailed ? (
              <p role="alert" className="df-chat__failed">
                <Icon name="triangle-alert" size={16} /> Not sent. Try again later.
              </p>
            ) : null}
          </>
        )}
      </footer>
      {deleting === null ? null : (
        <DeleteMessage
          note={deleting.body.kind === 'file' ? deleteNote(deleting.body.until, Date.now()) : null}
          isOffline={blockedBy === 'offline'}
          onDelete={() => conversations.deleteForEveryone(roomId, deleting.eventId ?? '')}
          onClose={() => setDeleting(null)}
        />
      )}
      {unchecked === null ? null : (
        <Dialog
          open
          onClose={() => setUnchecked(null)}
          title="DayFlow Messenger"
          className="df-msg-dialog"
        >
          <ChangedContactQuestion
            key={unchecked.userId}
            name={nameOf(unchecked.userId)}
            masked={masked}
            onNotYet={() => setUnchecked(null)}
            onCompare={actions.onCompare && (() => actions.onCompare?.(unchecked.userId))}
            onSendAnyway={() => void sendAnyway(unchecked.userId, unchecked.content)}
          />
        </Dialog>
      )}
    </section>
  );
}

const isOwnProblem = (block: Chat['blockedBy']): boolean =>
  block === 'no_recovery_key' || block === 'unconfirmed_device';

/** C2 under the name. A change after a comparison has its question (C1) instead. */
function PartnerNotice({
  trust,
  userId,
  name,
  masked,
}: {
  readonly trust: AppTrust;
  readonly userId: string;
  readonly name: string;
  readonly masked: boolean;
}): JSX.Element | null {
  const person = useTrust(trust, userId);
  if (person.hasUnconfirmedDevice) {
    return <TrustNotice notice={{ kind: 'unconfirmed_device' }} name={name} masked={masked} />;
  }
  return person.changedAt === null || person.changedAfterConfirmed ? null : (
    <TrustNotice notice={{ kind: 'changed', at: person.changedAt }} name={name} masked={masked} />
  );
}

/** Why a message waits, or why the field is gone. Never a reason about the other person. */
function Hint({
  chat: { kind, blockedBy, isInvitation },
  isOver,
  name,
}: {
  readonly chat: Chat;
  readonly isOver: boolean;
  readonly name: JSX.Element;
}): JSX.Element | null {
  const isGroup = kind === 'group';
  if (isInvitation) return <p className="df-chat__hint">Opening this chat…</p>;
  if (isOver) {
    return (
      <p className="df-chat__hint">
        {isGroup ? CANNOT_WRITE : <>{name} left this chat. You can’t write here any more.</>}
      </p>
    );
  }
  switch (blockedBy) {
    case 'waiting_for_member':
      return (
        <p className="df-chat__hint">
          {isGroup ? (
            'Nobody else has opened this group yet. Your message waits on this device.'
          ) : (
            <>
              {name} hasn’t opened this chat yet. Your message waits on this device and is sent when{' '}
              {name} has opened it and DayFlow is open here.
            </>
          )}
        </p>
      );
    case 'signing_out':
      return <p className="df-chat__hint">You’re signing out, so nothing is sent now.</p>;
    case 'no_recovery_key':
    case 'unconfirmed_device':
      return <p className="df-chat__hint">You can’t write on this device right now.</p>;
    default:
      return null;
  }
}

function DeleteMessage({
  note,
  isOffline,
  onDelete,
  onClose,
}: {
  /** What stays of a file. */
  readonly note: string | null;
  readonly isOffline: boolean;
  readonly onDelete: () => Promise<void>;
  readonly onClose: () => void;
}): JSX.Element {
  const [isWorking, setIsWorking] = useState(false);
  const [status, setStatus] = useState('');
  const go = async (): Promise<void> => {
    if (isOffline) return setStatus('You need a connection to delete a message.');
    setIsWorking(true);
    setStatus('');
    try {
      await onDelete();
      onClose();
    } catch {
      setIsWorking(false);
      setStatus(FAILED);
    }
  };
  return (
    <Dialog open onClose={onClose} title="DayFlow Messenger" className="df-msg-dialog">
      <MessengerScreen
        heading="Delete this message?"
        status={status}
        actions={[
          { label: 'Keep it', style: 'primary', onPress: onClose },
          {
            label: 'Delete for everyone',
            style: 'danger',
            isBusy: isWorking,
            onPress: () => void go(),
          },
        ]}
      >
        <p>
          It disappears from this chat for everyone who is still in it. Someone may already have
          read or copied it.
        </p>
        {note === null ? null : <p>{note}</p>}
      </MessengerScreen>
    </Dialog>
  );
}

/** New messages politely and once, "Not sent" as an alert and once. */
function useAnnouncements(
  items: readonly TimelineItem[],
  nameOf: (userId: string) => string,
  masked: boolean,
): { readonly news: string; readonly alert: string } {
  const [said, setSaid] = useState({ news: '', alert: '' });
  const last = useRef<string | null>(null);
  const failed = useRef<ReadonlySet<string> | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a change of the messages is news.
  useEffect(() => {
    const news = arrivedAfter(items, last.current).map(({ senderId, body }) => {
      if (masked) return 'New message';
      if (body.kind === 'file' && body.text.trim() === '') {
        return fileLabel(body.shows, nameOf(senderId), body.name);
      }
      const isRead = body.kind === 'text' || body.kind === 'file';
      return isRead ? `${nameOf(senderId)}: ${body.text}` : 'New message';
    });
    last.current = items.at(-1)?.key ?? null;
    const failing = new Set(
      items.filter(({ delivery }) => delivery === 'not_sent').map(({ key }) => key),
    );
    const known = failed.current ?? failing;
    const hasNewFailure = [...failing].some((key) => !known.has(key));
    failed.current = failing;
    if (news.length > 0) setSaid((was) => ({ ...was, news: news.join('. ') }));
    if (hasNewFailure) setSaid((was) => ({ ...was, alert: 'Not sent. Try again later.' }));
    else if (failing.size === 0) setSaid((was) => (was.alert === '' ? was : { ...was, alert: '' }));
  }, [items]);
  return said;
}
