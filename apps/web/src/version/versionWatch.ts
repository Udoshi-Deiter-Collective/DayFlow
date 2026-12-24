/**
 * Finds out that a newer DayFlow is live than the one this tab runs. Only a page load fetches a new
 * version, so a tab that stays open would never know. Pure: clock, timers and network are injected.
 */

export const EVERY_MS = 15 * 60_000;
/** The least time between two questions, however often the tab is shown and hidden. */
export const GAP_MS = 60_000;
export const LATER_MS = 24 * 60 * 60_000;
export const BUILD_ID = /^[\w-]{16}$/;

export interface VersionDeps {
  /** The id in this page. Anything that is no id, as in development, turns the check off. */
  readonly own: string;
  readonly now: () => number;
  readonly visible: () => boolean;
  /** The id that is live, or null for an odd answer. May reject. */
  readonly ask: () => Promise<string | null>;
  /**
   * Whether loading this page again would bring that id. In the middle of a deployment it would not,
   * and a notice that a reload does not clear is worse than a late one.
   */
  readonly pageHas: (id: string) => Promise<boolean>;
  readonly setTimer: (fn: () => void, ms: number) => unknown;
  readonly clearTimer: (handle: unknown) => void;
}

export interface VersionState {
  readonly newer: boolean;
  /** Something the user opened did not load. */
  readonly missing: boolean;
  /** The user wants to reload, but typed text would be lost. */
  readonly asking: boolean;
}

export type NoticeAction = 'reload' | 'later' | 'keep' | 'force';

export const describeNotice = ({
  newer,
  missing,
  asking,
}: VersionState): { readonly text: string; readonly actions: readonly NoticeAction[] } | null => {
  if (asking) {
    return {
      text: 'Something you typed may not be saved yet. Reloading would lose it.',
      actions: ['keep', 'force'],
    };
  }
  if (!newer && !missing) return null;
  return {
    text: newer
      ? 'A new version of DayFlow is ready.'
      : 'Part of DayFlow did not load. Reload to try again.',
    actions: ['reload', 'later'],
  };
};

export interface VersionWatch {
  start(): void;
  /** The tab was shown or hidden, or came back online. */
  wake(): void;
  /** Also ends "Later". */
  signedIn(): void;
  /** A lazily loaded part is gone. `opened` when the user is waiting for it. */
  partMissing(opened: boolean): void;
  later(): void;
  askFirst(asking: boolean): void;
  state(): VersionState;
  subscribe(fn: () => void): () => void;
}

export const createVersionWatch = (deps: VersionDeps): VersionWatch => {
  const enabled = BUILD_ID.test(deps.own);
  const listeners = new Set<() => void>();
  let state: VersionState = { newer: false, missing: false, asking: false };
  let offered: string | null = null;
  let dismissed: { readonly id: string; readonly until: number } | null = null;
  let missing = false;
  let asking = false;
  let last = Number.NEGATIVE_INFINITY;
  let due = Number.POSITIVE_INFINITY;
  let timer: unknown = null;
  let busy = false;

  const publish = (): void => {
    const quiet = dismissed !== null && dismissed.id === offered && deps.now() < dismissed.until;
    const next = { newer: offered !== null && !quiet, missing, asking };
    if (
      next.newer === state.newer &&
      next.missing === state.missing &&
      next.asking === state.asking
    ) {
      return;
    }
    state = next;
    for (const fn of [...listeners]) fn();
  };

  const arm = (): void => {
    if (timer !== null) deps.clearTimer(timer);
    timer = null;
    if (!enabled || busy || !deps.visible() || due === Number.POSITIVE_INFINITY) return;
    timer = deps.setTimer(() => void check(), Math.max(0, due - deps.now()));
  };

  const check = async (): Promise<void> => {
    timer = null;
    if (busy || !deps.visible()) return;
    busy = true;
    last = deps.now();
    due = last + EVERY_MS;
    try {
      const id = await deps.ask();
      if (id === deps.own) offered = null;
      else if (id !== null && (id === offered || (await deps.pageHas(id)))) offered = id;
    } catch {
      // Offline or a server that is restarting. The next question will do.
    }
    busy = false;
    publish();
    arm();
  };

  const wake = (): void => {
    due = Math.min(due, Math.max(deps.now(), last + GAP_MS));
    arm();
  };

  return {
    start: () => {
      due = deps.now() + EVERY_MS;
      arm();
    },
    wake,
    signedIn: () => {
      dismissed = null;
      publish();
      wake();
    },
    partMissing: (opened) => {
      dismissed = null;
      missing ||= opened;
      publish();
      wake();
    },
    later: () => {
      dismissed = offered === null ? null : { id: offered, until: deps.now() + LATER_MS };
      missing = false;
      publish();
    },
    askFirst: (next) => {
      asking = next;
      publish();
    },
    state: () => state,
    subscribe: (fn) => {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
  };
};
