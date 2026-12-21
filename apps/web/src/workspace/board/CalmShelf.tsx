/**
 * The grid's calm shelf strip (D-16, BOARD-06): a labelled, collapsible bottom strip
 * "Calm shelf · N" listing every Watch that is not a tile, in engine order, each with its reason in
 * plain words and one restore button. Nothing leaves the board silently: tiles + this strip +
 * "outside this scenario" account for every Watch, and the header chip shows the same N.
 *
 * Restores are the dispatched inverse actions (T-05-20-01), so each writes the ledger and offers
 * the 30 s reasoned undo: unmute, wake, return from the shelf, resume, Essential only off, and Pin
 * for a Watch the engine itself shelved (core never shelves a pin).
 *
 * The list expands in mindful batches of five with a deliberate "Show N more" (D-20, T-05-20-03).
 * `board:shelf-show` (the header chip, ⌘K) expands it and focuses its heading through
 * `shelfFocusRequest`. Under the Privacy Curtain (05-25, T-05-20-02) a curtained Watch's name is
 * MASK and its restore button is named after "Hidden watch".
 */

import type { ActionId } from '@dayflow/ui';
import {
  type JSX,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { useDispatch } from '../actions/ActionDispatchProvider';
import { HIDDEN_WATCH, isCurtained } from '../privacy/curtain';
import { MaskedText } from '../privacy/MaskedText';
import type { RankedWatchEntry } from '../state/boardModel';
import { useBoard } from '../state/boardStore';
import { pageSlice, remaining, showMoreLabel } from './mindfulPaging';
import { shelfFocusRequest } from './shelfFocus';
import { isHubSignalId } from './watchBindings';

export interface CalmShelfProps {
  /** The shelf in engine order (`splitOrbitEntries(...).shelf`), the same list the chip counts. */
  readonly entries: readonly RankedWatchEntry[];
  /** The instant reasons are told against ("Muted until 14:00"). */
  readonly now: number;
}

interface Restore {
  readonly action: ActionId;
  /** Visible text; the accessible name adds the Watch name after it (label in name). */
  readonly text: string;
  readonly label: string;
}

const clock = (at: number): string =>
  new Date(at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

/** "14:00" today, "Mon 14:00" on another day. */
export const untilText = (at: number, now: number): string => {
  const sameDay = new Date(at).toDateString() === new Date(now).toDateString();
  if (sameDay) return clock(at);
  const day = new Date(at).toLocaleDateString(undefined, { weekday: 'short' });
  return `${day} ${clock(at)}`;
};

/** The reason words for one shelved entry. */
export const shelfReasonText = (
  entry: RankedWatchEntry,
  mutedUntil: number | undefined,
  now: number,
): string => {
  switch (entry.shelfReason) {
    case 'muted':
      return mutedUntil !== undefined && mutedUntil > now
        ? `Muted until ${untilText(mutedUntil, now)}`
        : 'Muted';
    case 'snoozed': {
      const until = entry.watch.snoozedUntil;
      return typeof until === 'number' && until > now
        ? `Snoozed until ${untilText(until, now)}`
        : 'Snoozed';
    }
    case 'paused':
      return 'Paused';
    case 'shelved':
      return 'Shelved by you';
    case 'essential-only':
      return 'Essential only';
    default:
      return 'Shelved by the board';
  }
};

/**
 * The one-step way back for an entry, or null when there is none to offer (a quiet Hub signal).
 * `name` is what the accessible name says ("Hidden watch" under the Privacy Curtain).
 */
export const restoreFor = (
  entry: RankedWatchEntry,
  name: string = entry.watch.name,
): Restore | null => {
  switch (entry.shelfReason) {
    case 'muted':
      return { action: 'topic:unmute', text: 'Unmute', label: `Unmute ${name}` };
    case 'snoozed':
      return { action: 'widget:unsnooze', text: 'Wake', label: `Wake ${name}` };
    case 'shelved':
      return { action: 'widget:unshelve', text: 'Return', label: `Return ${name} to the board` };
    case 'paused':
      return { action: 'widget:resume', text: 'Resume', label: `Resume ${name}` };
    case 'essential-only':
      return {
        action: 'tune:essential-toggle',
        text: 'Show all',
        label: `Show all watches, ${name} included (Essential only off)`,
      };
    default:
      // The engine's own calm shelf: pinning keeps it on the board. Hub signals cannot be pinned.
      return isHubSignalId(entry.watch.id)
        ? null
        : { action: 'widget:pin', text: 'Pin', label: `Pin ${name} to the board` };
  }
};

export function CalmShelf({ entries, now }: CalmShelfProps): JSX.Element | null {
  const dispatch = useDispatch();
  const { state } = useBoard();
  const mutedTopics = state.tuning.mutedTopics;
  const curtainOn = state.tuning.privacy;
  const headingId = useId();
  const listId = useId();
  const [expanded, setExpanded] = useState(false);
  const [pages, setPages] = useState(1);
  const toggleRef = useRef<HTMLButtonElement | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);
  // After a restore removes a row, or "Show more" adds some, focus lands on this row index.
  const focusRowRef = useRef<number | null>(null);

  const total = entries.length;
  const shown = pageSlice(entries, pages);
  const moreLabel = showMoreLabel(remaining(total, pages));

  // `board:shelf-show`: whichever grid is mounted takes the request (also one raised just before
  // this grid mounted, e.g. after the chip navigated here from another view).
  const requestSeq = useSyncExternalStore(
    shelfFocusRequest.subscribe,
    shelfFocusRequest.getSnapshot,
    shelfFocusRequest.getSnapshot,
  );
  useEffect(() => {
    if (requestSeq < 0 || total === 0 || !shelfFocusRequest.take()) return;
    setExpanded(true);
    const el = toggleRef.current;
    el?.focus({ preventScroll: true });
    el?.scrollIntoView({ block: 'nearest' });
  }, [requestSeq, total]);

  useLayoutEffect(() => {
    const index = focusRowRef.current;
    if (index === null) return;
    focusRowRef.current = null;
    const buttons = Array.from(
      listRef.current?.querySelectorAll<HTMLElement>('[data-shelf-row] button') ?? [],
    );
    const target = buttons[Math.min(index, buttons.length - 1)] ?? toggleRef.current;
    target?.focus({ preventScroll: true });
  });

  const restore = useCallback(
    (entry: RankedWatchEntry, action: ActionId, index: number): void => {
      focusRowRef.current = index;
      dispatch(action, { targetId: entry.watch.id, source: 'button' });
    },
    [dispatch],
  );

  if (total === 0) return null;

  return (
    <section className="df-calm-shelf" aria-labelledby={headingId} data-shelf-count={total}>
      <h2 className="df-calm-shelf__heading" id={headingId}>
        <button
          ref={toggleRef}
          type="button"
          className="df-calm-shelf__toggle df-ws-tabular"
          aria-expanded={expanded}
          aria-controls={listId}
          onClick={() => setExpanded((open) => !open)}
        >
          <span>Calm shelf · {total}</span>
          {/* aria-expanded already says open or closed; the hint is for sighted users. */}
          <span className="df-calm-shelf__hint" aria-hidden="true">
            {expanded ? 'Hide' : 'Show'}
          </span>
        </button>
      </h2>
      <div id={listId} hidden={!expanded}>
        {expanded ? (
          <>
            <ul ref={listRef} className="df-calm-shelf__list">
              {shown.map((entry, index) => {
                const masked = isCurtained(entry.watch, curtainOn);
                const way = restoreFor(entry, masked ? HIDDEN_WATCH : entry.watch.name);
                return (
                  <li
                    key={entry.watch.id}
                    className="df-calm-shelf__row"
                    data-shelf-row=""
                    data-watch-id={entry.watch.id}
                    data-shelf-reason={entry.shelfReason ?? 'engine'}
                    data-masked={masked ? 'true' : undefined}
                  >
                    <span className="df-calm-shelf__name">
                      <MaskedText text={entry.watch.name} masked={masked} />
                    </span>
                    <span className="df-calm-shelf__reason df-ws-tabular">
                      {shelfReasonText(entry, mutedTopics[entry.watch.id], now)}
                    </span>
                    {way === null ? (
                      <span className="df-calm-shelf__quiet">Returns when it needs you</span>
                    ) : (
                      <button
                        type="button"
                        className="df-calm-shelf__restore"
                        data-action={way.action}
                        aria-label={way.label}
                        onClick={() => restore(entry, way.action, index)}
                      >
                        {way.text}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
            {moreLabel !== null ? (
              <button
                type="button"
                className="df-calm-shelf__more"
                onClick={() => {
                  focusRowRef.current = shown.length;
                  setPages((p) => p + 1);
                }}
              >
                {moreLabel}
              </button>
            ) : null}
          </>
        ) : null}
      </div>
    </section>
  );
}
