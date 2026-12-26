import type { Conversation as Chat, MessengerPush, TimelineItem } from '@dayflow/messenger';
import { type JSX, useMemo, useSyncExternalStore } from 'react';
import { partnerOf, titleOf, UNKNOWN_NAME } from './chat/chatModel';
import type { AppConversations } from './clientHolder';
import type { Contact, ContactsApi } from './contacts/contactsApi';
import type { People } from './contacts/usePeople';
import { GroupDetailsDialog, GroupInvitationDialog, NewGroupDialog } from './groups/GroupDialogs';
import type { NameOf } from './groups/groupModel';
import { LeaveDialog } from './groups/LeaveDialog';
import { MessageDialog, type Person } from './MessageDialog';
import { MessageSettings } from './MessageSettings';
import { MessengerScreen } from './MessengerScreen';
import { BlockDialog } from './safety/BlockDialog';
import { RemoveContactDialog } from './safety/RemoveContactDialog';
import { ReportDialog } from './safety/ReportDialog';
import type { ReportSource } from './safety/reportSource';
import { sharedChats } from './safety/sharedChats';
import { collectChats, downloadChats } from './saveMessages';

/** Whom a block is about. Somebody who only asked to be a contact has no user ID here yet. */
export interface BlockTarget {
  readonly name: string;
  readonly userId: string | null;
  readonly contactId: string | null;
}

/** The one dialog that is open over the page. The chat is as it was at the opening. */
export type PageDialog =
  | { readonly kind: 'new_group' | 'settings' }
  | { readonly kind: 'invitation' | 'group' | 'person' | 'leave'; readonly chat: Chat }
  | { readonly kind: 'report'; readonly userId: string; readonly source: ReportSource }
  | {
      readonly kind: 'block';
      readonly target: BlockTarget;
      readonly source: ReportSource | null;
    }
  | { readonly kind: 'remove'; readonly contact: Contact };

export interface MessagesDialogsProps {
  readonly dialog: PageDialog;
  readonly conversations: AppConversations;
  readonly chats: readonly Chat[];
  readonly push?: MessengerPush | undefined;
  readonly people: People;
  readonly api: ContactsApi;
  readonly me: string;
  /** Null: nobody has told this device. */
  readonly nameOf: NameOf;
  readonly masked: boolean;
  /** Where there is something of this person to report, first of all in `roomId`. */
  readonly sourceOf: (userId: string, roomId: string | null) => ReportSource | null;
  readonly onShow: (dialog: PageDialog) => void;
  readonly onOpenChat: (roomId: string) => void;
  readonly onWrite: (userId: string) => void;
  /** D1. Null: it can't open here. */
  readonly onDevices: (() => void) | null;
  readonly onClose: () => void;
}

const NO_ITEMS: readonly TimelineItem[] = [];
const EMPTY = { getSnapshot: () => NO_ITEMS, subscribe: () => () => undefined };

export function MessagesDialogs(props: MessagesDialogsProps): JSX.Element {
  const { dialog, conversations, chats, people, api, me, nameOf, masked } = props;
  const { sourceOf, onShow, onOpenChat, onClose } = props;
  const readMarks = useSyncExternalStore(
    conversations.readMarks.subscribe,
    conversations.readMarks.getSnapshot,
  );
  const nameOr = (userId: string): string => nameOf(userId) ?? UNKNOWN_NAME;
  const title = (chat: Chat): string => titleOf(chat, me, nameOr);
  const isOffline = !navigator.onLine || chats.some((c) => c.blockedBy === 'offline');
  const contacts = useMemo(
    (): readonly Person[] | null =>
      people.contacts?.flatMap(({ status, userId, displayName }) =>
        status === 'accepted' && userId !== null ? [{ userId, name: displayName }] : [],
      ) ?? null,
    [people.contacts],
  );
  const showBlock = (userId: string, source: ReportSource | null): void =>
    onShow({
      kind: 'block',
      target: { name: nameOr(userId), userId, contactId: null },
      source,
    });
  const showReport = (userId: string, roomId: string): void => {
    const source = sourceOf(userId, roomId);
    if (source !== null) onShow({ kind: 'report', userId, source });
  };

  switch (dialog.kind) {
    case 'new_group':
      return (
        <NewGroupDialog
          contacts={contacts ?? []}
          masked={masked}
          onCreate={async (name, userIds) => {
            const roomId = await conversations.createGroup(name, userIds);
            onClose();
            onOpenChat(roomId);
          }}
          onClose={onClose}
        />
      );
    case 'settings':
      return (
        <MessageSettings
          push={props.push}
          readMarks={readMarks}
          onReadMarks={conversations.setReadMarks}
          myName={people.myName}
          onDevices={props.onDevices}
          onSave={async () => {
            const saved = await collectChats(
              conversations,
              (roomId) => {
                const chat = chats.find((c) => c.roomId === roomId);
                return chat === undefined ? UNKNOWN_NAME : title(chat);
              },
              nameOr,
              new AbortController().signal,
            );
            await downloadChats(saved);
            return saved.missing;
          }}
          loadBlocked={api.blocks}
          onUnblock={api.unblock}
          masked={masked}
          onClose={onClose}
        />
      );
    case 'invitation': {
      const { roomId, inviterId } = dialog.chat;
      return (
        <GroupInvitationDialog
          inviterName={inviterId === null ? UNKNOWN_NAME : nameOr(inviterId)}
          myName={people.myName}
          masked={masked}
          onJoin={async () => {
            await conversations.join(roomId);
            onClose();
            onOpenChat(roomId);
          }}
          onDecline={async () => {
            await conversations.leave(roomId);
            onClose();
          }}
          onClose={onClose}
        />
      );
    }
    case 'group': {
      const chat = chats.find((c) => c.roomId === dialog.chat.roomId) ?? dialog.chat;
      const { roomId } = chat;
      return (
        <GroupDetailsDialog
          chat={chat}
          title={title(chat)}
          me={me}
          nameOf={nameOf}
          contacts={contacts}
          masked={masked}
          onInvite={(userId) => conversations.invite(roomId, userId)}
          onRename={(name) => conversations.renameGroup(roomId, name)}
          onRemove={(userId) => conversations.removeFromGroup(roomId, userId)}
          onWrite={(userId) => {
            onClose();
            props.onWrite(userId);
          }}
          canReport={(userId) => sourceOf(userId, roomId) !== null}
          onReport={(userId) => showReport(userId, roomId)}
          onBlock={(userId) => showBlock(userId, sourceOf(userId, roomId))}
          onLeave={() => onShow({ kind: 'leave', chat })}
          onClose={onClose}
        />
      );
    }
    case 'person': {
      const { roomId } = dialog.chat;
      const userId = partnerOf(dialog.chat, me);
      const source = userId === null ? null : sourceOf(userId, roomId);
      return (
        <MessageDialog onClose={onClose}>
          <MessengerScreen
            heading={masked ? 'This person' : title(dialog.chat)}
            actions={[
              { label: 'Cancel', style: 'primary', onPress: onClose },
              ...(userId === null || source === null
                ? []
                : [{ label: 'Report', onPress: () => showReport(userId, roomId) }]),
              ...(userId === null
                ? []
                : [{ label: 'Block', onPress: () => showBlock(userId, source) }]),
            ]}
          />
        </MessageDialog>
      );
    }
    case 'leave': {
      const { chat } = dialog;
      const partner = partnerOf(chat, me);
      const name = title(chat);
      return (
        <LeaveDialog
          chat={
            chat.kind === 'group'
              ? { kind: 'group', name, isMadeByMe: chat.creatorId === me }
              : {
                  kind: 'direct',
                  name,
                  isContact: contacts?.some((c) => c.userId === partner) ?? false,
                }
          }
          masked={masked}
          onLeave={() => conversations.leave(chat.roomId)}
          onLeft={onClose}
          onClose={onClose}
        />
      );
    }
    case 'report':
    case 'block':
      return <Safety {...props} dialog={dialog} {...{ nameOr, title, isOffline, showBlock }} />;
    case 'remove': {
      const { id, userId, displayName } = dialog.contact;
      return (
        <RemoveContactDialog
          name={displayName}
          chats={userId === null ? null : sharedChats(chats, userId, title)}
          isOffline={isOffline}
          masked={masked}
          onRemove={() => api.remove(id)}
          onRemoved={() => {
            void people.refresh();
            onClose();
          }}
          onClose={onClose}
        />
      );
    }
  }
}

/** Report and block: both follow the messages of one chat while they are open. */
function Safety({
  dialog,
  conversations,
  chats,
  people,
  api,
  me,
  masked,
  onClose,
  nameOr,
  title,
  isOffline,
  showBlock,
}: MessagesDialogsProps & {
  readonly dialog: Extract<PageDialog, { readonly kind: 'report' | 'block' }>;
  readonly nameOr: (userId: string) => string;
  readonly title: (chat: Chat) => string;
  readonly isOffline: boolean;
  readonly showBlock: (userId: string, source: ReportSource | null) => void;
}): JSX.Element {
  const { source } = dialog;
  const roomId = source?.roomId ?? null;
  const timeline = useMemo(
    () => (roomId === null ? EMPTY : conversations.timeline(roomId)),
    [conversations, roomId],
  );
  const items = useSyncExternalStore(timeline.subscribe, timeline.getSnapshot);
  const reportOn = (userId: string, name: string) => ({
    person: { userId, name },
    ...{ me, items },
    openedEventId: source?.eventId ?? null,
    nameOf: nameOr,
    onEarlier: async () => (roomId === null ? 'all' : conversations.showEarlier(roomId)),
    onSend: api.sendReport,
  });

  if (dialog.kind === 'report') {
    const { userId } = dialog;
    return (
      <ReportDialog
        {...reportOn(userId, nameOr(userId))}
        isOffline={isOffline}
        masked={masked}
        onBlock={() => showBlock(userId, source)}
        onClose={onClose}
      />
    );
  }
  const { name, userId, contactId } = dialog.target;
  return (
    <BlockDialog
      name={name}
      chats={userId === null ? null : sharedChats(chats, userId, title)}
      isOffline={isOffline}
      masked={masked}
      report={userId === null || source === null ? null : reportOn(userId, name)}
      onBlock={async () => {
        // As a contact if possible: the list of blocked people has a name only for contacts.
        const known =
          contactId ?? people.contacts?.find((c) => userId !== null && c.userId === userId)?.id;
        const target =
          known === undefined && userId !== null ? { userId } : { contactId: known ?? '' };
        const isDone = await api.block(target);
        if (isDone) void people.refresh();
        return isDone;
      }}
      onHide={(shared) => {
        // Also a chat that one of the two has not opened, or has left.
        const others = chats.filter((c) => c.kind === 'direct' && partnerOf(c, me) === userId);
        return conversations.hide([...new Set([...shared, ...others.map((c) => c.roomId)])]);
      }}
      onClose={onClose}
    />
  );
}
