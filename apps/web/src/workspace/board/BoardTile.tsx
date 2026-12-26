/**
 * One salience-grid tile (BOARD-01): a Watch's real Phase 3 forms, bound from retained store data
 * (`cardBinding.ts` over `useCardData`), sized by the engine's tier. The hero tile renders the hero
 * figure (`bindHeroForm`); its 64 px size depends on `@dayflow/ui/forms.css` (research Pitfall 9),
 * which `BoardGrid` imports.
 *
 * Every form is an SVG with a summary `aria-label`, followed by its lossless table twin, visually
 * hidden, so a screen reader gets every value as text (ACCESSIBILITY.md table-twin rule). Text from
 * the store reaches the DOM only as React text nodes (T-05-19-01).
 *
 * The tile is a focusable region so Tab and J/K reach it in salience order. A click outside its
 * controls shows the Watch in the panel beside the board. Enter on the tile dispatches `widget:open`
 * and opens the shared spread (05-21, D-13). Its header carries the D-12 action cluster, revealed on hover or focus inside the
 * tile (05-20). While the board-wide Why overlay is open (05-22, BOARD-04) the header shows a small
 * visual badge, "rank · dominant term", from the same rows the overlay panel lists.
 *
 * Privacy Curtain (TUNE-04, 05-25): a curtained Watch (financial, or marked private) masks its
 * name, every form glyph and every twin cell in the DOM. The forms are built from the original input
 * so the card keeps its exact shape; the twin is projected from the redacted input, whose caption is
 * the label. The tile carries `data-masked`, and its controls are named "Hidden watch".
 */

import '../why/why.css';
import type { HorizonLens } from '@dayflow/core';
import type { AnyFormInput, DisplayState, FormTree, SizeTier } from '@dayflow/forms';
import { computeDisplayState } from '@dayflow/forms';
import {
  FORM_BUILDERS,
  type FormBuilder,
  FormView,
  type GalleryTwinModel,
  redactAnyFormInput,
  TableTwinView,
  TWIN_PROJECTORS,
  type TwinProjector,
} from '@dayflow/ui';
import {
  type CSSProperties,
  type JSX,
  type KeyboardEvent,
  type MouseEvent,
  useCallback,
  useId,
  useMemo,
} from 'react';
import { useDispatch } from '../actions/ActionDispatchProvider';
import { HIDDEN_WATCH, isCurtained } from '../privacy/curtain';
import { MaskedText } from '../privacy/MaskedText';
import type { RankedWatchEntry } from '../state/boardModel';
import { useBoard } from '../state/boardStore';
import { useWhyOverlay } from '../why/whyOverlayStore';
import { ActionCluster } from './ActionCluster';
import { bindCardForms, bindHeroForm, type CardTier, type WatchCardData } from './cardBinding';
import type { GridItem } from './gridLayout';
import { showInPanel } from './showInPanel';
import { useCardDataState } from './useCardData';
import { bindingFor, isHubSignalId, isSampleWatch } from './watchBindings';

/** The faucet convention the engine reads (05-10/05-12): a closed desk is `desk:<desk>`. */
const FAUCET_PREFIX = 'desk:';

/** Data read from the store at render time is current by construction (no age chip). */
const CURRENT: DisplayState = computeDisplayState({
  observedAtMs: 0,
  nowMs: 0,
  cadenceMs: 3_600_000,
  confidence: 1,
  inSegmentObs: Number.MAX_SAFE_INTEGER,
});

interface FormParts {
  readonly tree: FormTree | null;
  readonly twin: GalleryTwinModel | null;
}

const parts = <T,>(
  build: FormBuilder<T> | undefined,
  project: TwinProjector<T> | undefined,
  input: T,
  tier: SizeTier,
): FormParts => ({
  tree: build === undefined ? null : build(input, tier, CURRENT),
  twin: project === undefined ? null : project(input, CURRENT),
});

/**
 * One bound form input → its SVG tree and lossless twin at a tier (the spread reuses it). Masked:
 * the tree is built from the original input (some layouts depend on label length, so geometry must
 * not move) and FormView masks its glyphs; the twin comes from the redacted input.
 */
export const formParts = (input: AnyFormInput, tier: SizeTier, masked = false): FormParts => {
  if (!masked) return unmaskedParts(input, tier);
  return {
    tree: unmaskedParts(input, tier).tree,
    twin: unmaskedParts(redactAnyFormInput(input), tier).twin,
  };
};

const unmaskedParts = (input: AnyFormInput, tier: SizeTier): FormParts => {
  const b = FORM_BUILDERS;
  const p = TWIN_PROJECTORS;
  switch (input.form) {
    case 'stat-tile':
      return parts(b.statTile, p.statTile, input, tier);
    case 'hero':
      return parts(b.hero, p.hero, input, tier);
    case 'bullet':
      return parts(b.bullet, p.bullet, input, tier);
    case 'arc-meter':
      return parts(b.arcMeter, p.arcMeter, input, tier);
    case 'sparkline':
      return parts(b.sparkline, p.sparkline, input, tier);
    case 'baseline-band':
      return parts(b.baselineBand, p.baselineBand, input, tier);
    case 'flow':
      return parts(b.flow, p.flow, input, tier);
    case 'heat-grid':
      return parts(b.heatGrid, p.heatGrid, input, tier);
    case 'status-list':
      return parts(b.statusList, p.statusList, input, tier);
    case 'horizon-strip':
      return parts(b.horizonStrip, p.horizonStrip, input, tier);
  }
};

/** Clicks on these, inside the tile, run the control instead of opening the spread. */
const TILE_CONTROLS = 'button, a, input, select, textarea, [role="menu"], [role="menuitem"]';

const cardTierOf = (tier: SizeTier): CardTier => (tier === 'shelved' ? 'compact' : tier);

const formsFor = (data: WatchCardData, tier: CardTier): readonly AnyFormInput[] =>
  tier === 'hero' ? [bindHeroForm(data)] : bindCardForms(data, tier);

/** A promoted Hub signal is live text, not a measured series: its headline as a status row. */
export const hubForms = (entry: RankedWatchEntry): readonly AnyFormInput[] => {
  const lead = entry.leadStory;
  if (lead === null) return [];
  if (lead.forms !== undefined) return lead.forms;
  return [
    {
      form: 'status-list',
      rows: [
        {
          status: lead.urgent === true ? 'warning' : 'good',
          label: lead.headline,
          value: lead.age,
        },
      ],
    },
  ];
};

function TileForms({
  forms,
  tier,
  masked,
}: {
  readonly forms: readonly AnyFormInput[];
  readonly tier: CardTier;
  readonly masked: boolean;
}): JSX.Element {
  const rendered = useMemo(
    () => forms.map((f) => formParts(f, tier, masked)),
    [forms, tier, masked],
  );
  return (
    <div className="df-tile__forms">
      {rendered.map((part, i) => (
        // Forms come from a pure binding in a fixed order per tier; the index is a stable key.
        // biome-ignore lint/suspicious/noArrayIndexKey: fixed-order binding output
        <div className="df-tile__form" key={i}>
          {part.tree !== null ? <FormView tree={part.tree} masked={masked} /> : null}
          {part.twin !== null ? (
            <div className="df-tile__twin">
              <TableTwinView model={part.twin} masked={masked} />
            </div>
          ) : null}
        </div>
      ))}
    </div>
  );
}

function TilePlaceholder({ label }: { readonly label: string }): JSX.Element {
  return (
    <div className="df-tile__placeholder">
      <span className="df-tile__placeholder-bar" aria-hidden="true" />
      <span
        className="df-tile__placeholder-bar df-tile__placeholder-bar--short"
        aria-hidden="true"
      />
      <span className="df-tile__placeholder-text">{label}</span>
    </div>
  );
}

function DataTileBody({
  entry,
  tier,
  version,
  now,
  lens,
  masked,
}: {
  readonly entry: RankedWatchEntry;
  readonly tier: CardTier;
  readonly version: number;
  readonly now: number;
  readonly lens: HorizonLens;
  readonly masked: boolean;
}): JSX.Element {
  const { data, status } = useCardDataState({
    watchId: entry.watch.id,
    name: entry.watch.name,
    version,
    now,
    lens,
  });
  const forms = useMemo(() => (data === null ? null : formsFor(data, tier)), [data, tier]);
  if (forms !== null) return <TileForms forms={forms} tier={tier} masked={masked} />;
  const label =
    status === 'error'
      ? 'Could not read this watch from your device'
      : status === 'unavailable'
        ? 'Details show in the tab that owns your board'
        : 'Reading your data';
  return <TilePlaceholder label={label} />;
}

export interface BoardTileProps {
  readonly entry: RankedWatchEntry;
  readonly item: GridItem;
  readonly version: number;
  readonly now: number;
  readonly lens: HorizonLens;
}

export function BoardTile({ entry, item, version, now, lens }: BoardTileProps): JSX.Element {
  const headingId = useId();
  const tier = cardTierOf(item.tier);
  const isHero = entry.rankItem.isHero;
  const style: CSSProperties = { gridColumn: item.gridColumn, gridRow: item.gridRow };
  const hub = isHubSignalId(entry.watch.id);
  const hubBody = useMemo(() => (hub ? hubForms(entry) : null), [hub, entry]);
  const { coreTuning, state, focusWatch, focusedEntry } = useBoard();
  const masked = isCurtained(entry.watch, state.tuning.privacy);
  const desk = hub ? null : bindingFor(entry.watch.id).desk;
  const sourceClosed =
    desk === null
      ? null
      : coreTuning.intake.intentionalGate.gatedSourceIds.includes(`${FAUCET_PREFIX}${desk}`);
  const snoozed = (entry.watch.snoozedUntil ?? 0) > now;
  const dispatch = useDispatch();
  const watchId = entry.watch.id;
  const why = useWhyOverlay();
  const whyRow = why.state.open ? why.byId.get(watchId) : undefined;

  const openSpread = useCallback((): void => {
    dispatch('widget:open', { targetId: watchId, source: 'button' });
  }, [dispatch, watchId]);

  const onClick = (event: MouseEvent<HTMLElement>): void => {
    const target = event.target;
    // The ⋯ menu is portaled: its clicks bubble through React but are not inside the tile.
    if (!(target instanceof Element) || !event.currentTarget.contains(target)) return;
    const control = target.closest(TILE_CONTROLS);
    if (control !== null && event.currentTarget.contains(control)) return;
    focusWatch(watchId);
    showInPanel();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    // Only the tile itself: Enter on a cluster button runs that button.
    if (event.key !== 'Enter' || event.target !== event.currentTarget) return;
    event.preventDefault();
    openSpread();
  };

  return (
    // The tile is a keyboard stop in salience order (BOARD-02, D-19); Enter opens its spread.
    <article
      className={`df-tile df-tile--${tier}`}
      style={style}
      data-widget-id={entry.watch.id}
      data-tier={item.tier}
      data-hero={isHero ? 'true' : 'false'}
      data-private={entry.watch.private ? 'true' : undefined}
      data-masked={masked ? 'true' : undefined}
      aria-labelledby={headingId}
      aria-current={focusedEntry?.watch.id === watchId ? 'true' : undefined}
      data-action="widget:open"
      // biome-ignore lint/a11y/noNoninteractiveTabindex: a keyboard stop in salience order (see above)
      tabIndex={0}
      onClick={onClick}
      onKeyDown={onKeyDown}
    >
      <header className="df-tile__head">
        <h3 className="df-tile__name" id={headingId}>
          {entry.rankItem.pinned ? '★ ' : ''}
          <MaskedText text={entry.watch.name} masked={masked} />
        </h3>
        {isSampleWatch(entry.watch.id) ? <span className="df-ws-badge">Sample</span> : null}
        {isHero ? <span className="df-ws-badge df-tile__hero-badge">Top of your board</span> : null}
        {whyRow !== undefined ? (
          <span className="df-why-badge df-ws-tabular" aria-hidden="true">
            {whyRow.rank} · {whyRow.badge}
          </span>
        ) : null}
        <ActionCluster
          watchId={entry.watch.id}
          watchName={masked ? HIDDEN_WATCH : entry.watch.name}
          pinned={entry.rankItem.pinned}
          snoozed={snoozed}
          isPrivate={entry.watch.private === true}
          variant="tile"
          hub={hub}
          sourceClosed={sourceClosed}
        />
      </header>
      {hubBody !== null ? (
        hubBody.length > 0 ? (
          <TileForms forms={hubBody} tier={tier} masked={masked} />
        ) : (
          <TilePlaceholder label="No update yet" />
        )
      ) : (
        <DataTileBody
          entry={entry}
          tier={tier}
          version={version}
          now={now}
          lens={lens}
          masked={masked}
        />
      )}
    </article>
  );
}
