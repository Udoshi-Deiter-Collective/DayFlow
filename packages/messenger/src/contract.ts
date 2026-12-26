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

/**
 * What became of a change of the keys that this browser began and did not see end, judged from fresh
 * answers (03-UI-SPEC, table "Real state found"). `path` and `reason` are those of the record.
 *
 * - `done`: the new setup is complete and this device is ready (K4). `variant` is what really
 *   happened: "lost" that ended with a new backup is `no_backup`.
 * - `unchanged`: all three public marks are those from before the change.
 * - `finish`: no usable setup, and this device holds its keys: `run({ kind: 'finish' })`.
 * - `needs_reset`: no usable setup, and this device does not hold them (I1).
 * - `obsolete`: a complete setup that this device cannot use. The record is deleted by this call.
 * - `no_answer`: nothing is known, also if the record cannot be read (U1, K5, K6).
 */
export type Resume = {
  readonly path: 'setup' | 'new_key' | 'start_again';
  readonly reason: NewKeyReason | null;
} & (
  | { readonly kind: 'done'; readonly variant: PathVariant }
  | { readonly kind: 'unchanged' | 'finish' | 'needs_reset' | 'obsolete' | 'no_answer' }
);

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
  /**
   * Null: this account has no open record here. Every opening with a record starts with this call.
   * It deletes the record only for `obsolete`; otherwise the app does, with `setRecord(scope, null)`
   * of the local state, at the points that 03-UI-SPEC names.
   */
  resume(): Promise<Resume | null>;
  prepare(): Promise<KeyDraft>;
  /**
   * Refuses a key that the person has not confirmed.
   *
   * `start_again` (D-12, D-29): the permission is tied to the new identity before anything changes
   * on the server. `refused`: certainly nothing changed, and the permission is void. `uncertain`:
   * ask `resume`. `new_key`: `conditions_changed` if a condition of `newKeyConditions` fails
   * immediately before the call; `halfDone` tells whether the old recovery key still works.
   */
  run(path: KeyPath, key: PreparedKey, onStep: (step: 1 | 2 | 3) => void): Promise<PathResult>;
  /** Length, typing errors and sync codes. Sends nothing. */
  checkText(text: string): KeyProblem | null;
  restore(text: string, onProgress: Progress): Promise<RestoreResult>;
  /** Goes on with a restore that did not get everything. */
  continueRestore(onProgress: Progress): Promise<'restored' | 'partly' | 'paused'>;
  /**
   * Which way to a new recovery key is open now, and the first obstacle if not (N1). Without a
   * backup on the server `hasBackup` is false and only `lost` counts: null means that
   * `{ kind: 'new_key', reason: 'no_backup' }` can run.
   */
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

/**
 * One comparison of seven emoji (E1 to E5), with a device of one's own or with a contact.
 *
 * - `starting`: asked, no answer yet. `waiting`: the other side has the request (E2).
 * - `incoming`: the other side asks; `accept` or `stop`.
 * - `compare`: both show `emoji`; `same` or `different`. `iAgreed`: waiting for the other side.
 * - `confirmed`: both agreed, and a fresh answer of the server shows the signature (E4).
 * - `different`: one side said so; nobody is confirmed (E5).
 * - `ended`: stopped, no answer for 10 minutes, or the connection was lost. Nobody is confirmed.
 */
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

export type ActiveComparison = Comparison & {
  readonly withUserId: string;
  readonly withDeviceId: string | null;
};

/** A device of my own that has keys on the server. */
export interface OwnDevice {
  readonly matrixDeviceId: string;
  readonly isThisDevice: boolean;
  /**
   * My identity signed it, and this device knows that identity to be mine: it holds its keys, or
   * emoji were compared. The only mark that may be shown as "Confirmed".
   */
  readonly confirmed: boolean;
  /**
   * The identity that the server names signed it. A device without the keys cannot know more, so
   * this is enough to offer a comparison with that device (R1, L1), and never to call it confirmed.
   */
  readonly signed: boolean;
}

export interface MessengerTrust {
  person(userId: string): Readable<PersonTrust>;
  sendWithoutChecking(userId: string): Promise<void>;
  /**
   * Every device of mine that has keys on the server, this one first, from a fresh answer each
   * time. Null without one: the list is never guessed. A device that only the relay knows has no
   * keys yet and is missing here.
   */
  ownDevices(): Promise<readonly OwnDevice[] | null>;
  /**
   * Both answer with the ID of the comparison, and reject with `MessengerError` if none can begin:
   * one is running, the person shares no chat with me, or has no confirmed device. The reason is
   * never told (D-18).
   */
  compareWithPerson(userId: string): Promise<string>;
  /**
   * A device of my own. On a device that lacked the keys, `confirmed` brings them within seconds:
   * `keys.inspect()` then says `ready`, and `keys.continueRestore()` fetches the earlier messages
   * without a recovery key (it answers `paused` until the keys are here).
   */
  compareWithDevice(deviceId: string): Promise<string>;
  /**
   * The one comparison of the moment, or null. `withDeviceId` is null for a contact. A request from
   * anyone but my own devices and people I share a chat with never shows up here.
   */
  readonly comparison: Readable<ActiveComparison | null>;
  /** Answers an `incoming` one. */
  accept(): Promise<void>;
  /** "They are the same." */
  same(): Promise<void>;
  /** "They are different." Ends it on both sides. */
  different(): Promise<void>;
  /** Ends it at any point, and takes a result that was shown (`confirmed`, `different`, `ended`) away. */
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
  /** Another person rang, and this person neither answered nor declined. */
  | { readonly kind: 'missed_call'; readonly video: boolean }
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
  /** While `isWaitingForMe`: since when, epoch ms. */
  readonly waitingSince?: number;
  readonly hasNew: boolean;
  /** Missed calls that this person has not seen yet. Missing: none. */
  readonly missedCalls?: number;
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

/** A call that rings now. */
export interface CallRing {
  readonly roomId: string;
  readonly callId: string;
  readonly from: string;
  readonly video: boolean;
  /** Local time in ms, at which the ringing stops. */
  readonly until: number;
}

export interface CallDevice {
  readonly userId: string;
  readonly deviceId: string;
}

/** The key with which one device encrypts what it sends into a call. */
export interface CallKey extends CallDevice {
  readonly roomId: string;
  readonly key: Uint8Array<ArrayBuffer>;
  readonly index: number;
}

/** Ringing and media keys. Both travel encrypted. */
export interface MessengerCalls {
  readonly userId: string;
  readonly deviceId: string;
  readonly incoming: Readable<CallRing | null>;
  readonly declined: Readable<{ readonly callId: string; readonly userId: string } | null>;
  dismiss(callId: string): void;
  /** Answers with the ID of the call. */
  ring(roomId: string, video: boolean): Promise<string>;
  decline(roomId: string, callId: string): Promise<void>;
  /** This person joined the call that last rang in the room, so none of their devices missed it. */
  answered(roomId: string): Promise<void>;
  isMember(roomId: string, userId: string): boolean;
  /** Only to devices of members that their owner confirmed. */
  sendKey(
    roomId: string,
    to: readonly CallDevice[],
    key: Uint8Array<ArrayBuffer>,
    index: number,
  ): Promise<void>;
  /** Answers with the way to stop listening. */
  onKey(listener: (key: CallKey) => void): () => void;
}

/**
 * Where the homeserver reports new messages: only DayFlow's own push gateway, and only event and
 * room IDs (`event_id_only`). The policy module inside Synapse refuses everything else.
 */
export interface MessengerPush {
  register(pushkey: string, gatewayUrl: string): Promise<void>;
  remove(pushkey: string): Promise<void>;
}

export interface MessengerClient {
  readonly calls: MessengerCalls;
  readonly push: MessengerPush;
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
