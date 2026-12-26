/**
 * The widget spread (D-13): one shared component, opened identically from a grid tile, an Orbit
 * node and an In-orbit row through `widget:open`. Sections, in reading order:
 *
 *   1. the full forms (`spreadFormsFor`), each followed by its larger lossless table twin, visible
 *      (the Phase 3 D-07 deferred twin lands here), not collapsed;
 *   2. "Why it's here" (`WhyContent`, from the engine's real decomposition; D-14, BOARD-03);
 *   3. the action cluster, always visible (`ActionCluster variant="spread"`; D-12);
 *   4. stories, as links opening the publisher's page, paged mindfully (D-20);
 *   5. History: this Watch's last ten board-ledger rows (05-14);
 *   6. a provenance footer that says honestly where the data comes from (D-31).
 *
 * While it is open the Orbit's ambient motion is frozen (ADR-0014 'spread') and the engine's focus
 * lock holds reflow (`setExpanded`). The store is read only on the leader tab: in a follower tab,
 * while the engine boots or on the stub, the forms and History say so calmly instead of failing.
 * Store and feed text reaches the DOM only as React text nodes (T-05-21-02).
 *
 * Privacy Curtain (TUNE-04, 05-25): for a curtained Watch the title reads "Hidden watch", the forms
 * and twins are masked structurally, story headlines and History details read MASK, and every
 * control is named after "Hidden watch". The body carries `data-masked`.
 */

import '@dayflow/ui/forms.css';
import './board.css';
import './spread.css';
import type { AnyFormInput } from '@dayflow/forms';
import { FormView, TableTwinView } from '@dayflow/ui';
import { type JSX, useEffect, useId, useMemo, useState } from 'react';
import { WAITING_ID } from '../messenger/board/waiting';
import { openRequest } from '../messenger/openRequest';
import { motionFreeze } from '../orbit/motionFreeze';
import { HIDDEN_WATCH, isCurtained } from '../privacy/curtain';
import { MaskedText } from '../privacy/MaskedText';
import { type BoardEnginePort, isLivePort } from '../state/boardEnginePort';
import type { RankedWatchEntry, WorkspaceStory } from '../state/boardModel';
import { useBoard } from '../state/boardStore';
import { Dialog } from '../ui/Dialog';
import { ActionCluster } from './ActionCluster';
import { formParts, hubForms } from './BoardTile';
import { MINDFUL_BATCH, pageSlice, remaining, showMoreLabel } from './mindfulPaging';
import {
  HISTORY_LIMIT,
  type HistoryRow,
  historyFor,
  holdStateFor,
  provenanceFor,
  safeStoryUrl,
  spreadFormsFor,
} from './spreadModel';
import { useCardDataState } from './useCardData';
import { WhyContent } from './WhyContent';
import { bindingFor, isHubSignalId, isSampleWatch } from './watchBindings';

/** The faucet convention the engine reads (05-10/05-12): a closed desk is `desk:<desk>`. */
const FAUCET_PREFIX = 'desk:';
/** The ledger read covers the newest rows of the whole scope; the Watch's own are filtered out. */
const LEDGER_READ_ROWS = 500;

const HISTORY_TIME = new Intl.DateTimeFormat(undefined, {
  weekday: 'short',
  hour: 'numeric',
  minute: '2-digit',
});

export interface WidgetSpreadProps {
  readonly watchId: string;
  /** The board's engine port: the live one sets the focus lock and serves History. */
  readonly port: BoardEnginePort;
  readonly onClose: () => void;
}

function SpreadForms({
  forms,
  masked,
}: {
  readonly forms: readonly AnyFormInput[];
  readonly masked: boolean;
}): JSX.Element {
  const rendered = useMemo(
    () => forms.map((f) => formParts(f, 'primary', masked)),
    [forms, masked],
  );
  return (
    <div className="df-spread__forms">
      {rendered.map((part, i) => (
        // Forms come from a pure binding in a fixed order; the index is a stable key.
        // biome-ignore lint/suspicious/noArrayIndexKey: fixed-order binding output
        <figure className="df-spread__form" key={i}>
          {part.tree !== null ? <FormView tree={part.tree} masked={masked} /> : null}
          {part.twin !== null ? (
            <div className="df-spread__twin">
              <TableTwinView model={part.twin} masked={masked} />
            </div>
          ) : null}
        </figure>
      ))}
    </div>
  );
}

function SpreadData({
  entry,
  version,
  now,
  masked,
}: {
  readonly entry: RankedWatchEntry;
  readonly version: number;
  readonly now: number;
  readonly masked: boolean;
}): JSX.Element {
  const { coreTuning } = useBoard();
  const { data, status } = useCardDataState({
    watchId: entry.watch.id,
    name: entry.watch.name,
    version,
    now,
    lens: coreTuning.attention.horizonLens,
  });
  const forms = useMemo(() => (data === null ? null : spreadFormsFor(data)), [data]);
  if (forms !== null) return <SpreadForms forms={forms} masked={masked} />;
  const label =
    status === 'error'
      ? 'Could not read this watch from your device'
      : status === 'unavailable'
        ? 'Details show in the tab that owns your board'
        : 'Reading your data';
  return <p className="df-spread__placeholder">{label}</p>;
}

function SpreadStories({
  stories,
  masked,
}: {
  readonly stories: readonly WorkspaceStory[];
  readonly masked: boolean;
}): JSX.Element {
  const [pages, setPages] = useState(1);
  const shown = pageSlice(stories, pages);
  const more = showMoreLabel(remaining(stories.length, pages));
  if (stories.length === 0) return <p className="df-spread__empty">No stories yet.</p>;
  return (
    <>
      <ul className="df-spread__stories">
        {shown.map((story) => {
          const href = safeStoryUrl(story.url);
          return (
            <li key={story.id} className="df-spread__story">
              {href !== null ? (
                <a href={href} target="_blank" rel="noopener noreferrer">
                  <MaskedText text={story.headline} masked={masked} />
                  <span className="df-spread__sr"> (opens in a new tab)</span>
                </a>
              ) : (
                <span>
                  <MaskedText text={story.headline} masked={masked} />
                </span>
              )}
              <small className="df-spread__meta">
                {story.source} · {story.age}
              </small>
            </li>
          );
        })}
      </ul>
      {more !== null ? (
        <button
          type="button"
          className="df-bento-pill-btn df-spread__more"
          onClick={() => setPages((p) => p + 1)}
        >
          {more}
        </button>
      ) : null}
    </>
  );
}

type HistoryState =
  | { readonly status: 'loading' | 'unavailable' | 'error' }
  | { readonly status: 'ready'; readonly rows: readonly HistoryRow[] };

function useWatchHistory(port: BoardEnginePort, watchId: string, revision: string): HistoryState {
  const live = isLivePort(port) ? port : null;
  const [state, setState] = useState<HistoryState>({ status: 'loading' });
  // biome-ignore lint/correctness/useExhaustiveDependencies: `revision` re-reads after an action
  useEffect(() => {
    if (live === null) {
      setState({ status: 'unavailable' });
      return;
    }
    let cancelled = false;
    live.readBoardHistory(LEDGER_READ_ROWS).then(
      (entries) => {
        if (cancelled) return;
        setState(
          entries === null
            ? { status: 'unavailable' }
            : { status: 'ready', rows: historyFor(entries, watchId, HISTORY_LIMIT) },
        );
      },
      () => {
        if (!cancelled) setState({ status: 'error' });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [live, watchId, revision]);
  return state;
}

function SpreadHistory({
  state,
  masked,
}: {
  readonly state: HistoryState;
  readonly masked: boolean;
}): JSX.Element {
  if (state.status !== 'ready') {
    const text =
      state.status === 'loading'
        ? 'Reading your history'
        : state.status === 'error'
          ? 'Could not read the history from your device'
          : 'History shows in the tab that owns your board';
    return <p className="df-spread__empty">{text}</p>;
  }
  if (state.rows.length === 0) return <p className="df-spread__empty">No changes yet.</p>;
  return (
    <ol className="df-spread__history">
      {state.rows.map((row) => (
        <li key={row.id} className="df-spread__history-row" data-history-op={row.label}>
          <span className="df-spread__history-label">
            {row.label}
            {row.undone ? <span className="df-spread__undone"> (undone)</span> : null}
          </span>
          {row.detail !== null ? (
            <span className="df-spread__meta">
              <MaskedText text={row.detail} masked={masked} />
            </span>
          ) : null}
          {row.atMs !== null ? (
            <time className="df-spread__meta" dateTime={new Date(row.atMs).toISOString()}>
              {HISTORY_TIME.format(row.atMs)}
            </time>
          ) : null}
        </li>
      ))}
    </ol>
  );
}

function SpreadSection({
  title,
  className,
  children,
}: {
  readonly title: string;
  readonly className: string;
  readonly children: JSX.Element | readonly JSX.Element[] | null;
}): JSX.Element {
  const id = useId();
  return (
    <section className={`df-spread__section ${className}`} aria-labelledby={id}>
      <h3 className="df-spread__heading" id={id}>
        {title}
      </h3>
      {children}
    </section>
  );
}

const findEntry = (
  entries: readonly RankedWatchEntry[],
  shelved: readonly RankedWatchEntry[],
  watchId: string,
): RankedWatchEntry | null =>
  entries.find((e) => e.watch.id === watchId) ??
  shelved.find((e) => e.watch.id === watchId) ??
  null;

export function WidgetSpread({ watchId, port, onClose }: WidgetSpreadProps): JSX.Element {
  const { entries, shelvedEntries, ranked, coreTuning, engineVersion, state } = useBoard();
  const entry = findEntry(entries, shelvedEntries, watchId);
  const masked = entry !== null && isCurtained(entry.watch, state.tuning.privacy);

  // ADR-0014: an open spread holds the Orbit still; the focus lock holds reflow (research §328).
  useEffect(() => {
    motionFreeze.set('spread', true);
    const live = isLivePort(port) ? port : null;
    live?.setExpanded(true);
    return () => {
      motionFreeze.set('spread', false);
      live?.setExpanded(false);
    };
  }, [port]);

  const watch = entry?.watch ?? null;
  // A user action changes one of these fields; History re-reads after it (and on each snapshot).
  const revision = `${engineVersion}|${watch?.pinned}|${watch?.snoozedUntil}|${watch?.shelved}|${watch?.private}`;
  const history = useWatchHistory(port, watchId, revision);

  if (entry === null) {
    return (
      <Dialog open onClose={onClose} title="Watch not found" className="df-spread">
        <p className="df-spread__empty">This watch is no longer on your board.</p>
      </Dialog>
    );
  }

  const hub = isHubSignalId(watchId);
  const desk = hub ? null : bindingFor(watchId).desk;
  const gated = coreTuning.intake.intentionalGate.gatedSourceIds;
  const sourceClosed = desk === null ? null : gated.includes(`${FAUCET_PREFIX}${desk}`);
  const snoozedUntil = entry.watch.snoozedUntil ?? null;
  const snoozed = (snoozedUntil ?? 0) > ranked.computedAt;
  const holdState = holdStateFor(ranked, watchId, coreTuning.attention.sensory === 'still');
  const hubBody = hub ? hubForms(entry) : null;

  return (
    <Dialog
      open
      onClose={onClose}
      title={masked ? HIDDEN_WATCH : entry.watch.name}
      className="df-spread"
    >
      <div
        className="df-spread__body"
        data-spread-id={watchId}
        data-private={entry.watch.private ? 'true' : undefined}
        data-masked={masked ? 'true' : undefined}
      >
        {isSampleWatch(watchId) ? <span className="df-ws-badge">Sample</span> : null}
        <SpreadSection title="Now" className="df-spread__now">
          {hubBody !== null ? (
            hubBody.length > 0 ? (
              <SpreadForms forms={hubBody} masked={masked} />
            ) : (
              <p className="df-spread__empty">No update yet.</p>
            )
          ) : (
            <SpreadData
              entry={entry}
              version={ranked.version ?? 0}
              now={ranked.computedAt}
              masked={masked}
            />
          )}
        </SpreadSection>

        <SpreadSection title="Why it's here" className="df-spread__why">
          <div>
            <WhyContent
              item={entry.rankItem}
              kind={bindingFor(watchId).kind}
              evidence={entry.rankItem.evidence}
              holdState={holdState}
              snoozedUntil={snoozedUntil}
              tuningNote={
                sourceClosed === true
                  ? 'You closed this source: its new stories are not counted'
                  : undefined
              }
              hub={hub}
              headingLevel={4}
            />
            {watchId === WAITING_ID ? (
              <>
                <p className="df-why__note">{masked ? HIDDEN_WATCH : entry.leadStory?.dek}</p>
                <button
                  type="button"
                  className="df-ws-btn"
                  onClick={() => {
                    onClose();
                    openRequest.set({ name: null });
                  }}
                >
                  Open messages
                </button>
              </>
            ) : null}
          </div>
        </SpreadSection>

        <SpreadSection title="Actions" className="df-spread__actions">
          <ActionCluster
            watchId={watchId}
            watchName={masked ? HIDDEN_WATCH : entry.watch.name}
            pinned={entry.rankItem.pinned}
            snoozed={snoozed}
            isPrivate={entry.watch.private === true}
            variant="spread"
            hub={hub}
            sourceClosed={sourceClosed}
          />
        </SpreadSection>

        <SpreadSection title="Stories" className="df-spread__stories-section">
          <SpreadStories key={watchId} stories={entry.stories} masked={masked} />
        </SpreadSection>

        <SpreadSection title="History" className="df-spread__history-section">
          <SpreadHistory state={history} masked={masked} />
        </SpreadSection>

        <footer className="df-spread__provenance">
          <p>{provenanceFor(watchId)}</p>
          <p className="df-spread__meta">
            Showing {MINDFUL_BATCH} stories at a time and the last {HISTORY_LIMIT} changes.
          </p>
        </footer>
      </div>
    </Dialog>
  );
}
