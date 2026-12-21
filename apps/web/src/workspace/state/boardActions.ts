/**
 * The discrete board overrides (BOARD-05, D-12, D-17): pin, mute for 24 h, snooze for 4 h, shelve
 * and private, and their inverses. This module is the only mutator for them. Every action:
 *
 * 1. computes the before/after of one field immutably and commits it to workspace state (the UI
 *    never waits on storage);
 * 2. appends a board-ledger row (DF-047), and for mutes also upserts the v3 `muted_topic` row so
 *    Phase 4's 24 h mute model and the workspace agree (TUNE-03);
 * 3. records the affinity interaction (pin → `hero_up`, mute → `dismiss`, snooze → `snooze`);
 * 4. shows a reasoned 30 s undo toast. Undo restores exactly the field it changed and appends a
 *    `revert` row that points at the original; nothing is ever deleted (T-05-14-01). Unmute writes
 *    an expired mute rather than deleting the row (T-05-14-02).
 *
 * Storage failures never block the change: state is already committed, and the user is told once
 * that it is saved on this device only for now.
 *
 * Hub signals (`hub-…`) are not Watches: they can be muted and unmuted (the candidate builder
 * honours their mute), but the Watch-field actions on them are refused with a plain toast.
 */

import type { InteractionKind } from '@dayflow/core';
import type { BoardActionEntry, BoardActionOp } from '@dayflow/store';
import type { DbClient } from '../../store-host/db-client';
import { isHubSignalId } from '../board/watchBindings';
import type { LiveBoardEnginePort } from './boardEnginePort';
import type { WorkspaceWatch } from './boardModel';

export const SNOOZE_MS = 4 * 3_600_000;
export const MUTE_MS = 24 * 3_600_000;
/** Mirrors the store's `BOARD_REASON_MAX_CHARS` (kept local: no store runtime in the main chunk). */
export const LEDGER_REASON_MAX = 140;
export const OFFLINE_NOTICE = 'Saved on this device only for now';
export const HUB_REFUSAL = 'Hub signals can be muted, not pinned, snoozed or shelved';

export type BoardActionDb = Pick<DbClient, 'appendBoardAction' | 'upsertMute'> &
  Partial<Pick<DbClient, 'appendInteraction'>>;

export interface BoardActionToasts {
  undo(text: string, reason: string, run: () => void): void;
  plain(text: string): void;
}

export interface BoardActionDeps {
  getWatches(): readonly WorkspaceWatch[];
  /** `tuning.mutedTopics`: id → muted-until epoch ms. */
  getMuted(): Readonly<Record<string, number>>;
  commitWatches(next: readonly WorkspaceWatch[], reason: string): void;
  commitMuted(next: Readonly<Record<string, number>>, reason: string): void;
  /** Display name for ids that are not Watches (Hub signals). */
  nameOf?(id: string): string | undefined;
  readonly db: BoardActionDb | null;
  readonly engine: Pick<LiveBoardEnginePort, 'intent' | 'recordInteraction'> | null;
  readonly toast: BoardActionToasts;
  now(): number;
  ulid(): string;
  readonly scope: string;
}

export interface BoardActions {
  pin(id: string): void;
  unpin(id: string): void;
  togglePin(id: string): void;
  mute24h(id: string): void;
  unmute(id: string): void;
  snooze(id: string): void;
  unsnooze(id: string): void;
  shelve(id: string): void;
  unshelve(id: string): void;
  setPrivate(id: string, value: boolean): void;
  /**
   * 05-26 History card: undo a stored ledger row. Restores the field (or mute) to the row's
   * `before` and appends a `revert` row pointing at it. False when the row cannot be reverted
   * (not a field or mute op, malformed `before`, or the Watch is gone).
   */
  revert(entry: BoardActionEntry): boolean;
}

type WatchField = 'pinned' | 'snoozedUntil' | 'shelved' | 'private';
type FieldValue = boolean | number | null;

interface WatchChange {
  readonly op: BoardActionOp;
  readonly field: WatchField;
  readonly value: FieldValue;
  readonly text: string;
  readonly reason: string;
  readonly interaction?: InteractionKind;
  readonly intent?: boolean;
}

const iso = (ms: number): string => new Date(ms).toISOString();

const clampReason = (text: string): string =>
  text.length <= LEDGER_REASON_MAX ? text : `${text.slice(0, LEDGER_REASON_MAX - 1)}…`;

/** The ledger's view of a field: absent pins/flags are `false`, an absent snooze is `null`. */
const normalized = (field: WatchField, raw: FieldValue | undefined): FieldValue => {
  if (field === 'snoozedUntil') return typeof raw === 'number' ? raw : null;
  return raw === true;
};

/** Set (or, for `undefined`, remove) one field without touching the rest of the Watch. */
const withField = (
  watch: WorkspaceWatch,
  field: WatchField,
  value: FieldValue | undefined,
): WorkspaceWatch => {
  const { [field]: _dropped, ...rest } = watch;
  return value === undefined ? rest : { ...rest, [field]: value };
};

const replaceWatch = (
  watches: readonly WorkspaceWatch[],
  id: string,
  update: (w: WorkspaceWatch) => WorkspaceWatch,
): readonly WorkspaceWatch[] => watches.map((w) => (w.id === id ? update(w) : w));

/** Which Watch field each revertible op changed. Mutes are handled separately. */
const OP_FIELD: Readonly<Partial<Record<BoardActionOp, WatchField>>> = {
  pin: 'pinned',
  unpin: 'pinned',
  snooze: 'snoozedUntil',
  unsnooze: 'snoozedUntil',
  shelve: 'shelved',
  unshelve: 'shelved',
  private: 'private',
  unprivate: 'private',
};

/** A stored `before` value for `field`, narrowed (ledger rows are untrusted stored data). */
const storedValue = (field: WatchField, before: unknown): FieldValue | undefined => {
  if (typeof before !== 'object' || before === null || !Object.hasOwn(before, field)) {
    return undefined;
  }
  const value = (before as Record<string, unknown>)[field];
  if (field === 'snoozedUntil') {
    return value === null || (typeof value === 'number' && Number.isFinite(value))
      ? value
      : undefined;
  }
  return typeof value === 'boolean' ? value : undefined;
};

const storedMute = (before: unknown): number | null | undefined => {
  if (typeof before !== 'object' || before === null) return undefined;
  const value = (before as Record<string, unknown>)['mutedUntil'];
  return value === null || (typeof value === 'number' && Number.isFinite(value))
    ? value
    : undefined;
};

const formatAgo = (ms: number): string => {
  const minutes = Math.floor(Math.max(0, ms) / 60_000);
  if (minutes < 1) return 'moments';
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h`;
};

export const createBoardActions = (deps: BoardActionDeps): BoardActions => {
  let warned = false;

  const warnOnce = (): void => {
    if (warned) return;
    warned = true;
    deps.toast.plain(OFFLINE_NOTICE);
  };

  /** Fire-and-forget a storage write; a missing DB or a refusal only costs the one-time notice. */
  const persist = (write: ((db: BoardActionDb) => Promise<void>) | null): void => {
    const db = deps.db;
    if (db === null || write === null) return;
    try {
      write(db).catch(warnOnce);
    } catch {
      warnOnce();
    }
  };

  const ledgerRow = (
    widgetId: string,
    op: BoardActionOp,
    reason: string,
    before: unknown,
    after: unknown,
    revertedByEntryId?: string,
  ): BoardActionEntry => ({
    id: deps.ulid(),
    createdAt: iso(deps.now()),
    actor: 'user',
    reason: clampReason(reason),
    widgetId,
    op,
    before,
    after,
    scope: deps.scope,
    ...(revertedByEntryId !== undefined ? { revertedByEntryId } : {}),
  });

  const interact = (widgetId: string, kind: InteractionKind): void => {
    if (deps.engine !== null) {
      // The live engine persists the event itself (scoped, queued while booting).
      deps.engine.recordInteraction(widgetId, kind);
      return;
    }
    const append = deps.db?.appendInteraction;
    if (append === undefined) return;
    persist((db) =>
      append.call(db, {
        id: deps.ulid(),
        widgetId,
        kind,
        atMs: deps.now(),
        dwellMs: 0,
        scope: deps.scope,
      }),
    );
  };

  const nameOf = (id: string): string =>
    deps.getWatches().find((w) => w.id === id)?.name ?? deps.nameOf?.(id) ?? id;

  const muteRow = (topic: string, expiresAtMs: number) => ({
    topic,
    scope: deps.scope,
    createdAt: iso(deps.now()),
    expiresAt: iso(expiresAtMs),
  });

  /** Apply one Watch-field change with ledger, interaction and undo. */
  const changeWatch = (id: string, build: (w: WorkspaceWatch) => WatchChange | null): void => {
    const watch = deps.getWatches().find((w) => w.id === id);
    if (watch === undefined) {
      if (isHubSignalId(id)) deps.toast.plain(HUB_REFUSAL);
      return;
    }
    const change = build(watch);
    if (change === null) return;
    const raw = watch[change.field];
    const before = { [change.field]: normalized(change.field, raw) };
    const after = { [change.field]: change.value };
    if (before[change.field] === after[change.field]) return;

    deps.commitWatches(
      replaceWatch(deps.getWatches(), id, (w) => withField(w, change.field, change.value)),
      change.text,
    );
    const entry = ledgerRow(id, change.op, change.text, before, after);
    persist((db) => db.appendBoardAction(entry));
    if (change.intent) deps.engine?.intent([id]);
    if (change.interaction !== undefined) interact(id, change.interaction);

    deps.toast.undo(change.text, change.reason, () => {
      const current = deps.getWatches();
      if (!current.some((w) => w.id === id)) return;
      deps.commitWatches(
        replaceWatch(current, id, (w) => withField(w, change.field, raw)),
        `Undid: ${change.text}`,
      );
      const revert = ledgerRow(id, 'revert', `Undid: ${change.text}`, after, before, entry.id);
      persist((db) => db.appendBoardAction(revert));
    });
  };

  /** Restore one mute key to `until` (or remove it) against the current map. */
  const withMute = (id: string, until: number | undefined): Readonly<Record<string, number>> => {
    const { [id]: _dropped, ...rest } = deps.getMuted();
    return until === undefined ? rest : { ...rest, [id]: until };
  };

  const changeMute = (
    id: string,
    op: 'mute' | 'unmute',
    next: number | undefined,
    text: string,
    reason: string,
  ): void => {
    const prev = deps.getMuted()[id];
    const before = { mutedUntil: prev ?? null };
    const after = { mutedUntil: next ?? null };
    deps.commitMuted(withMute(id, next), text);
    const entry = ledgerRow(id, op, text, before, after);
    persist((db) => db.appendBoardAction(entry));
    // Unmute is an expired mute, never a delete (T-05-14-02).
    persist((db) => db.upsertMute(muteRow(id, next ?? deps.now())));
    if (op === 'mute') interact(id, 'dismiss');

    deps.toast.undo(text, reason, () => {
      deps.commitMuted(withMute(id, prev), `Undid: ${text}`);
      const revert = ledgerRow(id, 'revert', `Undid: ${text}`, after, before, entry.id);
      persist((db) => db.appendBoardAction(revert));
      persist((db) => db.upsertMute(muteRow(id, prev ?? deps.now())));
    });
  };

  const pin = (id: string): void =>
    changeWatch(id, (w) => ({
      op: 'pin',
      field: 'pinned',
      value: true,
      text: `Pinned ${w.name}`,
      reason: 'Stays at the top of your board until you unpin it',
      interaction: 'hero_up',
      intent: true,
    }));

  const unpin = (id: string): void =>
    changeWatch(id, (w) => ({
      op: 'unpin',
      field: 'pinned',
      value: false,
      text: `Unpinned ${w.name}`,
      reason: 'The board decides its place again',
    }));

  const undoText = (entry: BoardActionEntry): string => `Undid: ${entry.reason}`;

  /** Revert a stored Watch-field row: the field goes back to `before`, a `revert` row is added. */
  const revertField = (entry: BoardActionEntry, field: WatchField): boolean => {
    const value = storedValue(field, entry.before);
    const watches = deps.getWatches();
    if (value === undefined || !watches.some((w) => w.id === entry.widgetId)) return false;
    const text = undoText(entry);
    // Already back at `before` (the user reversed it by hand): only the ledger records the undo.
    const current = watches.find((w) => w.id === entry.widgetId);
    if (current !== undefined && normalized(field, current[field]) !== value) {
      deps.commitWatches(
        replaceWatch(watches, entry.widgetId, (w) => withField(w, field, value)),
        text,
      );
    }
    const revert = ledgerRow(entry.widgetId, 'revert', text, entry.after, entry.before, entry.id);
    persist((db) => db.appendBoardAction(revert));
    return true;
  };

  const revertMute = (entry: BoardActionEntry): boolean => {
    const prev = storedMute(entry.before);
    if (prev === undefined) return false;
    const text = undoText(entry);
    deps.commitMuted(withMute(entry.widgetId, prev ?? undefined), text);
    const revert = ledgerRow(entry.widgetId, 'revert', text, entry.after, entry.before, entry.id);
    persist((db) => db.appendBoardAction(revert));
    persist((db) => db.upsertMute(muteRow(entry.widgetId, prev ?? deps.now())));
    return true;
  };

  return {
    revert: (entry) => {
      if (entry.op === 'mute' || entry.op === 'unmute') return revertMute(entry);
      const field = OP_FIELD[entry.op];
      return field === undefined ? false : revertField(entry, field);
    },
    pin,
    unpin,
    togglePin: (id) => {
      const watch = deps.getWatches().find((w) => w.id === id);
      if (watch?.pinned) unpin(id);
      else pin(id);
    },
    mute24h: (id) => {
      changeMute(
        id,
        'mute',
        deps.now() + MUTE_MS,
        `Muted ${nameOf(id)} for 24 hours`,
        'Back on your board in 24 h',
      );
    },
    unmute: (id) => {
      const until = deps.getMuted()[id];
      if (until === undefined) return;
      changeMute(
        id,
        'unmute',
        undefined,
        `Unmuted ${nameOf(id)}`,
        `Muted ${formatAgo(deps.now() - (until - MUTE_MS))} ago · back on your board`,
      );
    },
    snooze: (id) =>
      changeWatch(id, (w) => ({
        op: 'snooze',
        field: 'snoozedUntil',
        value: deps.now() + SNOOZE_MS,
        text: `Snoozed ${w.name} for 4 hours`,
        reason: 'Back on your board in 4 h',
        interaction: 'snooze',
      })),
    unsnooze: (id) =>
      changeWatch(id, (w) =>
        typeof w.snoozedUntil === 'number'
          ? {
              op: 'unsnooze',
              field: 'snoozedUntil',
              value: null,
              text: `Unsnoozed ${w.name}`,
              reason: 'Back on your board now',
            }
          : null,
      ),
    shelve: (id) =>
      changeWatch(id, (w) => ({
        op: 'shelve',
        field: 'shelved',
        value: true,
        text: `Shelved ${w.name}`,
        reason: 'On the calm shelf until you bring it back',
      })),
    unshelve: (id) =>
      changeWatch(id, (w) => ({
        op: 'unshelve',
        field: 'shelved',
        value: false,
        text: `Unshelved ${w.name}`,
        reason: 'Back on your board',
      })),
    setPrivate: (id, value) =>
      changeWatch(id, (w) => ({
        op: value ? 'private' : 'unprivate',
        field: 'private',
        value,
        text: value ? `Marked ${w.name} private` : `${w.name} is no longer private`,
        reason: value
          ? 'Masked whenever the Privacy Curtain is on'
          : 'Shown even when the Privacy Curtain is on',
      })),
  };
};
