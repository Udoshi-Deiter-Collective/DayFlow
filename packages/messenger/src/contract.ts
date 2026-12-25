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
// A new kind of content, or a relation, is one more member of these unions (Phase 4).

export type OutgoingContent = { readonly kind: 'text'; readonly text: string };

export type TimelineBody =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'waiting_for_key' | 'unreadable' | 'unprotected' | 'unsupported' };

export type Delivery = 'encrypting' | 'sending' | 'sent' | 'not_sent';

export interface TimelineItem {
  /** Stays the same after the server has given the message an ID. */
  readonly key: string;
  readonly eventId: string | null;
  readonly senderId: string;
  readonly isMine: boolean;
  readonly sentAt: number;
  readonly body: TimelineBody;
  readonly delivery: Delivery | null;
}

export type SendBlock =
  | 'offline'
  | 'no_recovery_key'
  | 'unconfirmed_device'
  | 'waiting_for_member'
  | 'check_contact'
  | 'signing_out';

export interface Conversation {
  readonly roomId: string;
  readonly kind: 'direct' | 'group';
  /** I was invited and have not joined yet. */
  readonly isInvitation: boolean;
  /** Joined or invited. */
  readonly memberIds: readonly string[];
  readonly blockedBy: SendBlock | null;
}

export interface MessengerConversations {
  readonly list: Readable<readonly Conversation[]>;
  timeline(roomId: string): Readable<readonly TimelineItem[]>;
  /** Answers with the ID of the room. */
  createDirect(userId: string): Promise<string>;
  join(roomId: string): Promise<void>;
  /** Answers with the item's `key`. */
  send(roomId: string, content: OutgoingContent): Promise<string>;
  retry(key: string): Promise<void>;
  discard(key: string): Promise<void>;
}

export interface MessengerClient {
  readonly conversations: MessengerConversations;
  readonly keys: MessengerKeys;
  readonly trust: MessengerTrust;
  readonly backup: Readable<BackupState>;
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
