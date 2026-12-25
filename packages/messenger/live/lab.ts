import type {
  BackupState,
  Conversation,
  KeyProblem,
  PathResult,
  RealState,
  RestoreResult,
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
  retry(key: string): Promise<void>;

  inspect(): Promise<RealState>;
  prepare(): Promise<string>;
  confirm(lastTwoGroups: string): boolean;
  run(kind: 'setup' | 'finish'): Promise<PathResult>;
  checkText(text: string): KeyProblem | null;
  restore(text: string): Promise<RestoreResult>;
  continueRestore(): Promise<string>;

  /** Every state of the backup since the client opened. */
  backupStates(): readonly BackupState[];
  hasKeptStore(): boolean;
  rescue(): Promise<string>;
  settleKeptStores(): Promise<void>;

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

export type LabCall = {
  [Name in keyof Lab]: Lab[Name] extends (...args: infer Args) => infer Result
    ? (...args: Args) => Promise<Awaited<Result>>
    : never;
};
