import type { BoardActionEntry } from '@dayflow/store';
import { redactText } from '@dayflow/ui';
import { type JSX, useEffect, useId, useMemo, useRef, useState } from 'react';
import { pageSlice, remaining, showMoreLabel } from '../../board/mindfulPaging';
import { useBoard } from '../../state/boardStore';
import { showToast } from '../../ui/Toast';
import { HISTORY_MAX_ROWS, type HistoryRow, maskNames, mergeHistory } from './historyModel';
import { historyRequest } from './historyRequest';

/** The newest stored board actions read for the card (T-05-26-03 caps the merged list too). */
const BOARD_READ_ROWS = HISTORY_MAX_ROWS;
/** A reorder's ledger row lands just after its snapshot; re-read a beat later. */
const REREAD_DELAY_MS = 250;
const CURTAIN_MASK = redactText('•');

const TIME = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});

type BoardHistory =
  | { readonly status: 'loading' | 'unavailable' | 'error' }
  | { readonly status: 'ready'; readonly entries: readonly BoardActionEntry[] };

const EMPTY: readonly BoardActionEntry[] = [];

/** The board ledger from this tab's store, re-read whenever the board or the engine moves. */
function useBoardLedger(revision: string): BoardHistory {
  const { livePort } = useBoard();
  const [state, setState] = useState<BoardHistory>({ status: 'loading' });
  // biome-ignore lint/correctness/useExhaustiveDependencies: `revision` re-reads after any change
  useEffect(() => {
    if (livePort === null) {
      setState({ status: 'unavailable' });
      return;
    }
    let cancelled = false;
    const read = (): void => {
      livePort.readBoardHistory(BOARD_READ_ROWS).then(
        (entries) => {
          if (cancelled) return;
          setState(entries === null ? { status: 'unavailable' } : { status: 'ready', entries });
        },
        () => {
          if (!cancelled) setState({ status: 'error' });
        },
      );
    };
    read();
    const timer = setTimeout(read, REREAD_DELAY_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [livePort, revision]);
  return state;
}

const BOARD_NOTE: Readonly<Record<Exclude<BoardHistory['status'], 'ready'>, string>> = {
  loading: 'Reading board actions from your device',
  unavailable: 'Board actions show in the tab that owns your board',
  error: 'Could not read board actions from your device',
};

/**
 * The one History list in the app (D-17): tuning changes, board actions and board reorders
 * together, newest first, each with its reasoned Undo. Tuning rows come from the device's tuning
 * ledger mirror, which also holds entries made before the store was attached; board rows come from
 * this tab's store. Under the Privacy Curtain every Watch name reads as the mask (T-05-26-04).
 */
export function HistoryCard(): JSX.Element {
  const { state, coreTuningStore, livePort, engineVersion, hubSignals, revertBoardAction } =
    useBoard();
  const [pages, setPages] = useState(1);
  const [bump, setBump] = useState(0);
  const headingId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);

  const tuning = coreTuningStore.getLedger();
  const revision = `${engineVersion}:${bump}:${tuning.length}:${state.w.length}:${JSON.stringify(
    state.w.map((w) => [w.id, w.pinned, w.snoozedUntil, w.shelved, w.private]),
  )}:${Object.keys(state.tuning.mutedTopics).join(',')}`;
  const ledger = useBoardLedger(revision);
  const board = ledger.status === 'ready' ? ledger.entries : EMPTY;
  const curtain = state.tuning.privacy;

  const rows = useMemo(() => {
    const nameById = new Map<string, string>([
      ...hubSignals.map((s): [string, string] => [s.id, s.name]),
      ...state.w.map((w): [string, string] => [w.id, w.name]),
    ]);
    const plain = (id: string): string => nameById.get(id) ?? id;
    if (!curtain) return mergeHistory(tuning, board, plain);
    const all = [...nameById.values()];
    return mergeHistory(
      tuning,
      board,
      (id) => redactText(plain(id)),
      (text) => maskNames(text, all, CURTAIN_MASK),
    );
  }, [tuning, board, curtain, hubSignals, state.w]);

  // `tune:history-open` brings the card into view once the lazy Studio has mounted it.
  useEffect(() => {
    const take = (): void => {
      if (!historyRequest.take()) return;
      headingRef.current?.scrollIntoView({ block: 'start' });
      headingRef.current?.focus();
    };
    take();
    return historyRequest.subscribe(take);
  }, []);

  const undo = (row: HistoryRow): void => {
    const action = row.undo;
    if (action === null) return;
    let done = false;
    if (action.kind === 'tuning-rollback') {
      done = coreTuningStore.rollback(action.entryId);
    } else if (action.kind === 'board-revert') {
      const entry = board.find((e) => e.id === action.entryId);
      done = entry !== undefined && revertBoardAction(entry);
    } else if (livePort !== null) {
      livePort.restoreLayout(action.order, action.tiers);
      done = true;
    }
    if (!done) {
      showToast('Nothing to undo');
      return;
    }
    showToast(action.kind === 'layout-restore' ? 'Restored the earlier board layout' : 'Undone');
    setBump((b) => b + 1);
  };

  const visible = pageSlice(rows, pages);
  const more = showMoreLabel(remaining(rows.length, pages));

  return (
    <section className="df-tune-section df-tune-history" aria-labelledby={headingId}>
      <div className="df-tune-section__head">
        <h3 id={headingId} ref={headingRef} tabIndex={-1}>
          History
        </h3>
        <span className="df-bento-muted">Tuning, board actions and reorders</span>
      </div>
      {ledger.status !== 'ready' ? (
        <p className="df-bento-muted" data-history-board={ledger.status}>
          {BOARD_NOTE[ledger.status]}
        </p>
      ) : null}
      {rows.length === 0 ? <p className="df-bento-muted">No changes yet.</p> : null}
      <ol
        className="df-ledger-list"
        data-tune-history-count={tuning.length}
        data-history-count={rows.length}
      >
        {visible.map((row) => (
          <li
            key={`${row.source}:${row.id}`}
            className="df-ledger-row df-history-row"
            data-history-source={row.source}
            data-history-undone={row.undone ? 'true' : 'false'}
          >
            <span className="df-history-row__text">
              <span>{row.text}</span>
              {row.detail !== null ? (
                <span className="df-history-row__meta">{row.detail}</span>
              ) : null}
              {row.at !== null ? (
                <time className="df-history-row__meta" dateTime={new Date(row.at).toISOString()}>
                  {TIME.format(row.at)}
                </time>
              ) : null}
            </span>
            {row.undo !== null ? (
              <button
                type="button"
                className="df-bento-pill-btn"
                aria-label={`Undo: ${row.text}`}
                onClick={() => undo(row)}
              >
                Undo
              </button>
            ) : null}
          </li>
        ))}
      </ol>
      {more !== null ? (
        <button
          type="button"
          className="df-bento-pill-btn df-tune-history__more"
          onClick={() => setPages((p) => p + 1)}
        >
          {more}
        </button>
      ) : null}
    </section>
  );
}
