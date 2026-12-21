/**
 * The widget spread's content logic (D-13, D-14, D-31), pure so the spread component only renders.
 *
 * - `historyFor`: one Watch's board-ledger rows (05-14) in plain words, newest first.
 * - `provenanceFor`: where a Watch's data comes from. Device-direct only for the sources the device
 *   itself fetches or computes (Open-Meteo, holidays, solar/lunar, NASA RSS); news-desk stories come
 *   through the DayFlow server aggregator and are never called device-direct (D-31, T-05-21-03).
 * - `holdStateFor`: why the Watch is not moving right now (feeds `describePlacement`).
 * - `spreadFormsFor`: the forms the spread renders, with display names for publisher ids.
 * - `termShares`: each named Why term's share of the decomposition.
 * - `safeStoryUrl`: only https story links become anchors (T-05-21-01).
 */

import type { AnyFormInput } from '@dayflow/forms';
import type { BoardActionEntry, BoardActionOp } from '@dayflow/store';
import { type HoldState, type SalienceDecomposition, TERM_LABELS } from '@dayflow/ui';
import type { RankedBoardSnapshot } from '../state/boardEnginePort';
import { bindCardForms, bindSpreadForms, type WatchCardData } from './cardBinding';
import { bindingFor } from './watchBindings';

/** The spread lists the last ten actions on a Watch (05-21). */
export const HISTORY_LIMIT = 10;

const OP_LABELS: Readonly<Record<BoardActionOp, string>> = {
  pin: 'Pinned',
  unpin: 'Unpinned',
  mute: 'Muted for 24 hours',
  unmute: 'Unmuted',
  snooze: 'Snoozed',
  unsnooze: 'Woken',
  shelve: 'Shelved',
  unshelve: 'Restored',
  private: 'Marked private',
  unprivate: 'Unmarked private',
  'keep-still': 'Layout held still',
  'release-still': 'Layout released',
  reflow: 'Moved by the board',
  'restore-layout': 'Layout restored',
  revert: 'Undone',
};

export interface HistoryRow {
  readonly id: string;
  readonly label: string;
  /** The ledger's own reason, shown where the label alone does not say it (reflows, undos). */
  readonly detail: string | null;
  /** Epoch ms, or null when the stored timestamp cannot be read. */
  readonly atMs: number | null;
  readonly actor: BoardActionEntry['actor'];
  /** A later `revert` row undid this one. */
  readonly undone: boolean;
}

const parseAt = (iso: string): number | null => {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
};

const DETAILED_OPS: ReadonlySet<BoardActionOp> = new Set(['reflow', 'revert']);

/**
 * The Watch's ledger rows, newest first (unreadable timestamps last), at most `limit` of them. A
 * row counts as undone when it carries `revertedByEntryId` or a `revert` row points back at it.
 */
export const historyFor = (
  entries: readonly BoardActionEntry[],
  widgetId: string,
  limit: number = HISTORY_LIMIT,
): readonly HistoryRow[] => {
  const mine = entries.filter((e) => e.widgetId === widgetId);
  const undoneIds = new Set<string>();
  for (const e of mine) {
    if (e.op === 'revert' && e.revertedByEntryId !== undefined) undoneIds.add(e.revertedByEntryId);
  }
  const rows = mine.map(
    (e): HistoryRow => ({
      id: e.id,
      label: OP_LABELS[e.op] ?? 'Changed',
      detail: DETAILED_OPS.has(e.op) || e.actor === 'system' ? e.reason : null,
      atMs: parseAt(e.createdAt),
      actor: e.actor,
      undone: e.op !== 'revert' && (e.revertedByEntryId !== undefined || undoneIds.has(e.id)),
    }),
  );
  const newestFirst = [...rows].sort((a, b) => {
    if (a.atMs === null || b.atMs === null) {
      return a.atMs === b.atMs ? 0 : a.atMs === null ? 1 : -1;
    }
    return b.atMs - a.atMs || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);
  });
  return newestFirst.slice(0, Math.max(0, limit));
};

/**
 * Desks whose stories the device fetches itself. Only the NASA RSS default feeds a desk directly
 * (store-host `RSS_SOURCE_DESKS`: `default:rss:nasa` → `space`); every other desk is the server
 * aggregator's `/alpha/news`.
 */
const DEVICE_DIRECT_DESKS: Readonly<Record<string, { provenance: string; publisher: string }>> = {
  space: { provenance: "From NASA's public feed, fetched by your device", publisher: 'NASA' },
};

const WEATHER_DAY_PROVENANCE =
  'From Open-Meteo, public holidays and on-device sun and moon times, fetched by your device';
const SERVER_DESK_PROVENANCE = 'Stories gathered by the DayFlow server from public feeds';
const HUB_PROVENANCE = 'From your connected work and school accounts, via the DayFlow server';
const SAMPLE_PROVENANCE = 'Sample watch: no source yet';

export const provenanceFor = (watchId: string): string => {
  const binding = bindingFor(watchId);
  if (binding.origin === 'hub') return HUB_PROVENANCE;
  if (binding.kind === 'weather-day') return WEATHER_DAY_PROVENANCE;
  if (binding.kind === 'desk' && binding.desk !== null) {
    return Object.hasOwn(DEVICE_DIRECT_DESKS, binding.desk)
      ? (DEVICE_DIRECT_DESKS[binding.desk]?.provenance ?? SERVER_DESK_PROVENANCE)
      : SERVER_DESK_PROVENANCE;
  }
  return SAMPLE_PROVENANCE;
};

export type HoldSnapshot = Partial<
  Pick<RankedBoardSnapshot, 'reason' | 'pendingReflow' | 'movedIds'>
>;

/** Keep-still beats the focus lock, which beats a held reflow (describePlacement's hold notes). */
export const holdStateFor = (
  snapshot: HoldSnapshot,
  watchId: string,
  stillActive: boolean,
): HoldState => {
  if (stillActive) return 'still';
  if (snapshot.reason === 'focus-lock') return 'focus-lock';
  if (snapshot.pendingReflow === true && !(snapshot.movedIds ?? []).includes(watchId)) {
    return 'held';
  }
  return 'none';
};

/**
 * Publisher ids → display names. The NASA desk's markers carry the source's row id as their
 * publisher (`storyMarkersFromFeedItems` uses `dimensions.feed`), so its breakdown would read as a
 * ULID; that desk has exactly one source, so every row is NASA (merged into one class).
 */
export const withPublisherNames = (data: WatchCardData): WatchCardData => {
  if (data.kind !== 'desk' || !Object.hasOwn(DEVICE_DIRECT_DESKS, data.desk)) return data;
  const name = DEVICE_DIRECT_DESKS[data.desk]?.publisher ?? data.desk;
  const n = data.publishers.reduce((sum, p) => sum + p.n, 0);
  return { ...data, publishers: data.publishers.length === 0 ? [] : [{ publisher: name, n }] };
};

/**
 * The spread's forms, in reading order. A desk leads with its card's headline figures (stat tile
 * and sparkline: the volume now) before the deeper spread forms; Weather & day and samples already
 * open with their card forms in `bindSpreadForms`.
 */
export const spreadFormsFor = (data: WatchCardData): readonly AnyFormInput[] => {
  const named = withPublisherNames(data);
  if (named.kind !== 'desk') return bindSpreadForms(named);
  return [...bindCardForms(named, 'primary'), ...bindSpreadForms(named)];
};

export interface TermShare {
  readonly label: string;
  /** Whole percent of the total absolute contribution. */
  readonly share: number;
}

const TERM_BY_LABEL: ReadonlyMap<string, string> = new Map(
  Object.entries(TERM_LABELS).map(([term, label]) => [label, term]),
);

/** Each named term's share of Σ|contribution|, in the order the explanation names them. */
export const termShares = (
  decomposition: SalienceDecomposition,
  labels: readonly string[],
): readonly TermShare[] => {
  const total = decomposition.decomposition.reduce((s, t) => s + Math.abs(t.contribution), 0);
  const out: TermShare[] = [];
  for (const label of labels) {
    const term = TERM_BY_LABEL.get(label);
    const part = decomposition.decomposition.find((t) => t.term === term);
    if (part === undefined) continue;
    const share = total > 0 ? Math.round((Math.abs(part.contribution) / total) * 100) : 0;
    out.push({ label, share });
  }
  return out;
};

export type WhyKind = 'desk' | 'weather-day' | 'sample';

/** The `describePlacement` kind for a Watch (Hub signals score like samples; see WhyContent). */
export const whyKindFor = (watchId: string): WhyKind => bindingFor(watchId).kind;

/** An https URL as a string, or null: nothing else becomes a story link. */
export const safeStoryUrl = (url: string | undefined): string | null => {
  if (url === undefined) return null;
  try {
    return new URL(url).protocol === 'https:' ? url : null;
  } catch {
    return null;
  }
};
