/**
 * Everything the app may know about the messenger. It names no type of the Matrix SDK, so that
 * importing it never pulls the SDK into another chunk (D-04).
 */

/** The snapshot is immutable, and a new object only when something changed. */
export interface Readable<T> {
  getSnapshot(): T;
  subscribe(listener: () => void): () => void;
}

// ---- What the app gives to the package ----

/** Holds tokens: keep it in memory only (D-06). */
export interface RelaySession {
  readonly homeserverUrl: string;
  readonly userId: string;
  readonly deviceId: string;
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly expiresAt: string;
}

export type SessionResult =
  | { readonly kind: 'session'; readonly session: RelaySession }
  /** `ended`: certainly over, local data goes. `signed_out`: any other 401, the encrypted store stays (D-33). */
  | { readonly kind: 'ended' | 'signed_out' | 'mismatch' | 'replaced' | 'refused' }
  | { readonly kind: 'unreachable'; readonly retryAfterMs: number | null };

export interface RelayPort {
  openSession(resumeDeviceId: string | null): Promise<SessionResult>;
  /** Ties a reset permission to the new public identity key. The same key from the same device again: true. */
  bindIdentityReset(permissionId: string, masterKey: string): Promise<boolean>;
  /**
   * The names of all who are in a group (`POST /v1/messenger/names`). Null: no answer or refused.
   * Without this function only the names of contacts are known.
   */
  groupNames?(roomId: string): Promise<readonly PersonName[] | null>;
}

export interface PersonName {
  readonly userId: string;
  readonly displayName: string;
}

export interface MessengerOptions {
  readonly accountScope: string;
  readonly relay: RelayPort;
  readonly now: () => number;
  readonly onStep?: (step: 'opening' | 'connecting') => void;
}

export type OpenResult<Client = MessengerClient> =
  | { readonly kind: 'open'; readonly client: Client }
  | { readonly kind: 'other_tab'; readonly whenFree: Promise<void> }
  | { readonly kind: 'unsupported' | 'unavailable' | 'ended' | 'signed_out' };

// ---- Keys and recovery ----

export type PublicMarks = {
  readonly storageKeyId: string | null;
  readonly identityKey: string | null;
  readonly backupVersion: string | null;
};

export type RealState =
  | { readonly kind: 'no_answer' }
  | { readonly kind: 'no_keys' }
  | {
      readonly kind: 'no_usable_setup';
      readonly holdsKeys: boolean;
      readonly marks: PublicMarks;
    }
  | {
      readonly kind: 'complete';
      readonly thisDevice: 'ready' | 'unsigned' | 'lacks_keys' | 'other_identity';
      readonly marks: PublicMarks;
    };

export type BackupState = 'complete' | 'running' | 'paused' | 'none' | 'unknown';

export type NewKeyReason = 'lost' | 'seen' | 'no_backup';
export type KeyPath =
  | { readonly kind: 'setup' | 'finish' }
  | { readonly kind: 'new_key'; readonly reason: NewKeyReason }
  | { readonly kind: 'start_again'; readonly permissionId: string };
export type PathVariant = 'setup' | NewKeyReason | 'start_again';

export type PathResult =
  | { readonly kind: 'done'; readonly variant: PathVariant; readonly rescue: RescueResult }
  | {
      readonly kind: 'conditions_changed';
      readonly reason: NewKeyObstacle;
      readonly halfDone: boolean;
    }
  | { readonly kind: 'refused' }
  | { readonly kind: 'uncertain' };

export type NewKeyObstacle =
  | 'unconfirmed'
  | 'keys_missing'
  | 'offline'
  | 'not_restored'
  | 'backup_unfinished'
  | 'backup_appeared';

export type NewKeyConditions = {
  readonly lost: NewKeyObstacle | null;
  readonly seen: NewKeyObstacle | null;
  readonly hasBackup: boolean;
};

export type RescueResult = 'nothing_to_do' | 'saved' | 'some_lost';

export type KeyProblem =
  | { readonly kind: 'length'; readonly found: number }
  | { readonly kind: 'typo' | 'sync_code' | 'wrong_key' | 'no_answer' };

/** Opaque. Holds a recovery key that is only in memory; printing it reveals nothing. */
export interface PreparedKey {
  readonly kind: 'prepared_key';
}

export interface KeyDraft {
  /** Shown once and never stored. */
  readonly text: string;
  confirms(lastTwoGroups: string): boolean;
  readonly prepared: PreparedKey;
}

export type RestoreResult =
  | { readonly kind: 'restored' | 'partly'; readonly rescue: RescueResult }
  | { readonly kind: 'problem'; readonly problem: KeyProblem }
  | { readonly kind: 'paused' };

export type Progress = (percent: number | null) => void;

export interface MessengerKeys {
  /** Fresh answers only. Without them: `no_answer`. */
  inspect(): Promise<RealState>;
  prepare(): Promise<KeyDraft>;
  /** Refuses a key that the person has not confirmed. */
  run(path: KeyPath, key: PreparedKey, onStep: (step: 1 | 2 | 3) => void): Promise<PathResult>;
  /** Length, typing errors and sync codes. Sends nothing. */
  checkText(text: string): KeyProblem | null;
  restore(text: string, onProgress: Progress): Promise<RestoreResult>;
  /** Goes on with a restore that did not get everything. */
  continueRestore(onProgress: Progress): Promise<'restored' | 'partly' | 'paused'>;
  newKeyConditions(): Promise<NewKeyConditions>;
  /** Tries every kept store. Safe to repeat. Deletes nothing. */
  rescue(): Promise<RescueResult>;
  /** Deletes kept stores that were rescued, or whose loss the person was told about. */
  settleKeptStores(): Promise<void>;
  readonly hasKeptStore: Readable<boolean>;
}

// ---- Trust ----

export interface PersonTrust {
  readonly userId: string;
  readonly confirmed: boolean;
  /** Was compared once, and the identity is another now. */
  readonly changedAfterConfirmed: boolean;
  readonly changedAt: number | null;
  readonly hasUnconfirmedDevice: boolean;
}

export type Comparison =
  | {
      readonly id: string;
      readonly kind: 'waiting' | 'incoming' | 'starting' | 'confirmed' | 'different' | 'ended';
    }
  | {
      readonly id: string;
      readonly kind: 'compare';
      readonly emoji: readonly { readonly symbol: string; readonly name: string }[];
      readonly iAgreed: boolean;
    };

export interface MessengerTrust {
  person(userId: string): Readable<PersonTrust>;
  sendWithoutChecking(userId: string): Promise<void>;
  /** Both answer with the ID of the comparison. */
  compareWithPerson(userId: string): Promise<string>;
  compareWithDevice(deviceId: string): Promise<string>;
  readonly comparison: Readable<
    (Comparison & { readonly withUserId: string; readonly withDeviceId: string | null }) | null
  >;
  accept(): Promise<void>;
  same(): Promise<void>;
  different(): Promise<void>;
  stop(): Promise<void>;
}

// ---- Conversations ----
/** A closed list: anything else that arrives is not shown. */
export type Reaction = 'thumbs_up' | 'heart' | 'laughing' | 'surprised' | 'sad' | 'thank_you';

/** Messages are named by their `eventId`, so only what the server has can be answered or edited. */
export type OutgoingContent =
  | { readonly kind: 'text'; readonly text: string; readonly replyTo?: string }
  | { readonly kind: 'edit'; readonly target: string; readonly text: string };

/** One file for each message. `text` goes with it and may be empty. At most 100 MB. */
export interface OutgoingFile {
  readonly file: Blob;
  readonly name: string;
  readonly text: string;
  readonly replyTo?: string;
}

export type TimelineBody =
  | { readonly kind: 'text'; readonly text: string }
  /**
   * `shows` follows what the sender stated, until `openFile` has looked at the content: the type of
   * the `Blob` it answers with decides. `until`: after it the file is not asked for any more.
   */
  | {
      readonly kind: 'file';
      readonly name: string;
      readonly size: number;
      readonly shows: 'picture' | 'audio' | 'download';
      /** Its name says that opening it can run a program. */
      readonly mayRun: boolean;
      readonly until: number;
      readonly text: string;
    }
  | {
      readonly kind: 'waiting_for_key' | 'unreadable' | 'unprotected' | 'unsupported' | 'deleted';
    }
  /** Groups only. */
  | { readonly kind: 'joined' | 'left'; readonly userId: string }
  | { readonly kind: 'renamed'; readonly name: string };

/** `waiting`: stored on this device, and goes out by itself. */
export type Delivery = 'waiting' | 'encrypting' | 'sending' | 'sent' | 'not_sent';

/** The message as it stands now. Both are null if it is not loaded; `text` also if it is gone. */
export interface Quote {
  readonly eventId: string;
  readonly senderId: string | null;
  readonly text: string | null;
  /** If the message is a file. */
  readonly fileName?: string;
}

export interface TimelineItem {
  /** Stays the same after the server has given the message an ID. */
  readonly key: string;
  readonly eventId: string | null;
  readonly senderId: string;
  readonly isMine: boolean;
  readonly sentAt: number;
  readonly body: TimelineBody;
  /** Of my message, or of my last edit of it. */
  readonly delivery: Delivery | null;
  readonly replyTo: Quote | null;
  readonly isEdited: boolean;
  /** Who has read this message of mine. Empty while read marks are off. */
  readonly readBy: readonly string[];
  readonly reactions: readonly {
    readonly reaction: Reaction;
    readonly userIds: readonly string[];
  }[];
}

export type SendBlock =
  | 'offline'
  | 'no_recovery_key'
  | 'unconfirmed_device'
  | 'waiting_for_member'
  /** Nobody else is in the chat any more. */
  | 'left_alone'
  /** `trust.person` of the members tells who has a new identity. */
  | 'check_contact'
  | 'signing_out';

export interface Conversation {
  readonly roomId: string;
  readonly kind: 'direct' | 'group';
  /** Of a group, once this device could read it. */
  readonly name: string | null;
  readonly creatorId: string;
  /** I was invited and have not joined yet. */
  readonly isInvitation: boolean;
  /** Who invited me, while `isInvitation`. */
  readonly inviterId: string | null;
  /** Joined or invited. */
  readonly memberIds: readonly string[];
  readonly joinedIds: readonly string[];
  readonly invitedIds: readonly string[];
  /**
   * With `offline` and `waiting_for_member` one can write: the message waits on this device. With
   * every other block `send` rejects.
   */
  readonly blockedBy: SendBlock | null;
  readonly isWaitingForMe: boolean;
  readonly hasNew: boolean;
  /** `key` of the first message that I have not read. */
  readonly firstNewKey: string | null;
  /** `text` is null for anything without a readable text. */
  readonly last: {
    readonly senderId: string;
    readonly text: string | null;
    readonly at: number;
  } | null;
}

export interface MessengerConversations {
  /** Waiting for me first, the longest wait on top; then the others, newest on top. */
  readonly list: Readable<readonly Conversation[]>;
  timeline(roomId: string): Readable<readonly TimelineItem[]>;
  /** Answers with the ID of the room. Opens the chat with this person if there is one. */
  createDirect(userId: string): Promise<string>;
  join(roomId: string): Promise<void>;
  /** Answers with the item's `key`, once the message is stored on this device. */
  send(roomId: string, content: OutgoingContent): Promise<string>;
  /**
   * Locks the file on this device, uploads it, and then writes the message. Answers with the item's
   * `key`. Rejects with `file_too_large`, `stopped` or `not_sent`; nothing was sent then.
   */
  sendFile(
    roomId: string,
    file: OutgoingFile,
    onProgress: (step: 'locking' | 'sending', percent: number) => void,
    stop: AbortSignal,
  ): Promise<string>;
  /**
   * Downloads, checks and unlocks a file. The type of the answer is `image/…` or `audio/…` only if
   * the content begins like one we show; otherwise `application/octet-stream`, to be saved only.
   * Rejects with `expired`, `damaged`, `no_answer` or `stopped`.
   */
  openFile(
    roomId: string,
    eventId: string,
    onProgress: (percent: number) => void,
    stop: AbortSignal,
  ): Promise<Blob>;
  retry(key: string): Promise<void>;
  discard(key: string): Promise<void>;
  /** Pressing one's own again removes it. */
  react(roomId: string, eventId: string, reaction: Reaction): Promise<void>;
  /** My messages only. Rejects if a part is left; to repeat it finishes the rest. */
  deleteForEveryone(roomId: string, eventId: string): Promise<void>;
  /** Adds at least 30 items. `all`: there is nothing before. */
  showEarlier(roomId: string): Promise<'more' | 'all'>;
  /** Everything that `timeline` shows now. */
  markRead(roomId: string): Promise<void>;
  /** Works both ways (D-04). The same on every device of this person. */
  readonly readMarks: Readable<boolean>;
  setReadMarks(on: boolean): Promise<void>;
  /** Takes the chat out of "Waiting for you" until the next message that would put it there. */
  nothingToAnswer(roomId: string): Promise<void>;
  /** 1 to 10 people. Answers with the ID of the room. */
  createGroup(name: string, userIds: readonly string[]): Promise<string>;
  /**
   * Another name for a group, for everybody in it and everybody who joins later. Up to 100 signs.
   * Rejects with `not_possible` for an empty name, and for a chat of two.
   */
  renameGroup(roomId: string, name: string): Promise<void>;
  invite(roomId: string, userId: string): Promise<void>;
  /** Only for the person who made the group. */
  removeFromGroup(roomId: string, userId: string): Promise<void>;
  /** Also declines an invitation. */
  leave(roomId: string): Promise<void>;
  /** Off the list at once, for example after a block (D-03). */
  hide(roomIds: readonly string[]): Promise<void>;
  /**
   * By user ID: names of people in groups, also of those seen before. For contacts the app has a
   * fresher name.
   */
  readonly names: Readable<Readonly<Record<string, string>>>;
  /** Keeps the names of contacts for the time after they are contacts no more. */
  rememberNames(names: readonly PersonName[]): Promise<void>;
  /** Text that was not sent yet, kept encrypted on this device. */
  draft(roomId: string): Promise<string>;
  setDraft(roomId: string, text: string): Promise<void>;
}

/** What a deletion of the local data would lose for good. */
export interface Unsent {
  /** Waiting, being sent or refused. */
  readonly messages: number;
  /** Chats with text that was not sent. */
  readonly drafts: number;
}

export interface MessengerClient {
  readonly conversations: MessengerConversations;
  readonly keys: MessengerKeys;
  readonly trust: MessengerTrust;
  readonly backup: Readable<BackupState>;
  readonly unsent: Readable<Unsent>;
  /**
   * Resolves once the client has stopped and the local data is settled. `closed`: on request.
   * `mismatch`: open again to get a new device; the old store is kept.
   */
  readonly closed: Promise<'closed' | 'ended' | 'signed_out' | 'mismatch' | 'refused'>;
  /** Before a sign-out. Nothing is sent until `false`; the backup goes on. */
  pauseSending(isPaused: boolean): void;
  /** Closes, then deletes everything local of this account. Rejects if something is left. */
  wipe(): Promise<void>;
  /** Stops and lets another tab take over. Deletes nothing. */
  close(): Promise<void>;
}
