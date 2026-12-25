import type {
  ActiveComparison,
  BackupState,
  Conversation,
  KeyProblem,
  NewKeyConditions,
  NewKeyReason,
  OutgoingContent,
  OwnDevice,
  PathResult,
  PersonTrust,
  Reaction,
  RealState,
  RestoreResult,
  Resume,
  TimelineItem,
} from '../src/contract.js';

/**
 * What the test page offers as `window.messengerLab`: the package as an app would use it, one call
 * for each. Everything that goes in and out is plain data.
 */
export interface Lab {
  /** Refreshes the DayFlow sign-in and opens the messenger, as the app does at a start. */
  open(scope: string): Promise<string>;
  /** Resolves when the tab that owns the messenger has let go. */
  waitForOtherTab(): Promise<void>;
  /** Why the client closed, once it has. */
  closed(): Promise<string>;
  close(): Promise<void>;
  ids(): { readonly userId: string; readonly deviceId: string };

  conversations(): readonly Conversation[];
  timeline(roomId: string): readonly TimelineItem[];
  createDirect(userId: string): Promise<string>;
  join(roomId: string): Promise<void>;
  /** The key of the message, or the code of the error. */
  send(roomId: string, text: string): Promise<string>;
  sendContent(roomId: string, content: OutgoingContent): Promise<string>;
  /**
   * Sends a file that the page makes from a seed, so that no large file lies anywhere: `size` bytes
   * that begin with `head`. The key of the message, or the code of the error.
   */
  sendFile(roomId: string, file: LabFile): Promise<string>;
  /** Every step of the uploads so far, as `sending 50`. */
  fileSteps(): readonly string[];
  /** Presses "Stop" for the upload that is running. */
  stopFile(): void;
  /** What `openFile` hands out, or the code of the error. */
  openFile(roomId: string, eventId: string): Promise<OpenedFile | string>;
  /** Of the file that `sendFile` makes. */
  hashOfFile(file: Pick<LabFile, 'size' | 'seed' | 'head'>): Promise<string>;
  retry(key: string): Promise<void>;
  react(roomId: string, eventId: string, reaction: Reaction): Promise<void>;
  /** `done`, or the code of the error. */
  deleteForEveryone(roomId: string, eventId: string): Promise<string>;
  showEarlier(roomId: string): Promise<'more' | 'all'>;
  markRead(roomId: string): Promise<void>;
  readMarks(): boolean;
  setReadMarks(on: boolean): Promise<void>;

  nothingToAnswer(roomId: string): Promise<void>;
  createGroup(name: string, userIds: readonly string[]): Promise<string>;
  invite(roomId: string, userId: string): Promise<void>;
  /** `done`, or the code of the error. */
  removeFromGroup(roomId: string, userId: string): Promise<string>;
  leave(roomId: string): Promise<void>;
  hide(roomIds: readonly string[]): Promise<void>;
  names(): Readonly<Record<string, string>>;
  draft(roomId: string): Promise<string>;
  setDraft(roomId: string, text: string): Promise<void>;
  person(userId: string): PersonTrust;
  sendWithoutChecking(userId: string): Promise<void>;
  ownDevices(): Promise<readonly OwnDevice[] | null>;

  /** The counter-test: keys also for devices that nobody confirmed. */
  trustEveryDevice(): void;
  /** What a comparison of emoji ends with, until there is one. */
  confirmPerson(userId: string): Promise<void>;
  /** What starting again ends with. The server must have allowed it. */
  replaceIdentity(): Promise<void>;
  /** The HTTP status of the answer. */
  kickAnyway(roomId: string, userId: string): Promise<number>;
  /** What a modified client could do: this content, encrypted, without any check of ours. */
  sendAnything(roomId: string, content: object): Promise<void>;
  /** The HTTP status of the answer. */
  redactAnything(roomId: string, eventId: string): Promise<number>;

  inspect(): Promise<RealState>;
  prepare(): Promise<string>;
  confirm(lastTwoGroups: string): boolean;
  /** With the key that was prepared last. For `start_again`: the permission of the relay. */
  run(
    kind: 'setup' | 'finish' | NewKeyReason | 'start_again',
    permissionId?: string,
  ): Promise<PathResult>;
  /** The steps that the last `run` reported, in order. */
  steps(): readonly number[];
  resume(): Promise<Resume | null>;
  /** What the app does when the person has read what became of an interrupted change. */
  forgetRecord(): Promise<void>;
  newKeyConditions(): Promise<NewKeyConditions>;
  /** A new backup with a new key although keys are missing here: what the check for "seen" prevents. */
  replaceBackupAnyway(): Promise<void>;

  comparison(): ActiveComparison | null;
  /** The id of the comparison, or the code of the error. */
  compareWithPerson(userId: string): Promise<string>;
  compareWithDevice(deviceId: string): Promise<string>;
  /** `done`, or the code of the error. */
  answerComparison(answer: 'accept' | 'same' | 'different' | 'stop'): Promise<string>;
  checkText(text: string): KeyProblem | null;
  restore(text: string): Promise<RestoreResult>;
  continueRestore(): Promise<string>;

  /** Every state of the backup since the client opened. */
  backupStates(): readonly BackupState[];
  hasKeptStore(): boolean;
  rescue(): Promise<string>;
  settleKeptStores(): Promise<void>;

  /** What must never leave this browser as it is. Read through the browser's own channel, never written out. */
  secrets(): Promise<LabSecrets>;

  /** For everything that follows in this page. */
  moveClock(ms: number): void;
  /** Databases and storage keys, sorted. */
  storedNames(): Promise<readonly string[]>;
  deleteDatabase(name: string): Promise<void>;
  /** Everything that this browser has stored, as text; bytes as one character each. */
  storedText(): Promise<string>;
  /** As a browser does that needs the space. Only while the messenger is closed. */
  deleteEncryptionStores(): Promise<void>;
}

export interface LabSecrets {
  /** The private keys of the identity, as the SDK hands them out. */
  readonly identity: readonly string[];
  readonly backupKey: string | null;
  /** The keys of every room that this browser can read. */
  readonly roomKeys: readonly string[];
  /** Of the Matrix session: access and refresh. */
  readonly matrixTokens: readonly string[];
  /** The relay's access token of this page. */
  readonly relayToken: string | null;
}

export interface LabFile {
  readonly name: string;
  /** What the browser would say about it. */
  readonly type: string;
  readonly size: number;
  readonly seed: number;
  readonly head: string;
  readonly text: string;
}
export interface OpenedFile {
  readonly size: number;
  readonly type: string;
  /** In hex. */
  readonly sha256: string;
}

export type LabCall = {
  [Name in keyof Lab]: Lab[Name] extends (...args: infer Args) => infer Result
    ? (...args: Args) => Promise<Awaited<Result>>
    : never;
};
