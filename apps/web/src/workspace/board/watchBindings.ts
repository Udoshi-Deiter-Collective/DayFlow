/**
 * Watch → engine binding (D-28 / D-32 / D-33).
 *
 * D-28: a Watch becomes an engine widget through what it reads. Desk-backed Watches read the
 * retained `feed.story` markers for their desk (story volume against the desk's own history);
 * the Weather Watch reads the day signals; every other Watch has no retained signal in Phase 5
 * and renders as an honest, labelled sample.
 * D-32: the Weather Watch is presented as "Weather & day" — sunrise/sunset, moon phase and holidays
 * ride on it instead of a new default Watch.
 * D-33: `templateRank` is the cold-start catalog order, used as a deterministic tiebreak so the
 * Day-0 hero and order are intentional rather than alphabetical. Custom Watches carry no rank.
 *
 * Desk ids match `NEWS_DESKS` from `@dayflow/connectors`; `space` is the NASA-marker desk derived
 * from the device-direct NASA RSS source (research Pattern 1), not a news-desk topic.
 */

export type WatchEngineKind = 'desk' | 'weather-day' | 'sample';

export interface WatchBinding {
  readonly kind: WatchEngineKind;
  readonly desk: string | null;
  readonly templateRank?: number;
  readonly displayName?: string;
  /**
   * `hub`: a promoted Business & School Suite deviation (Phase 5.2), not a Watch. It has no desk
   * history, so it scores like a sample, but it is live data and is never labelled "Sample".
   */
  readonly origin?: 'hub';
}

export const WEATHER_DAY_NAME = 'Weather & day';

/** The default Watch catalog order (boardStore DEFAULT_WATCHES); index = template rank. */
export const DEFAULT_WATCH_ORDER = [
  'local',
  'weather',
  'world',
  'culture',
  'fintech',
  'social',
  'tech',
  '0',
  '1',
  '2',
  '3',
  '4',
  'solana',
] as const;

export type DefaultWatchId = (typeof DEFAULT_WATCH_ORDER)[number];

export const WATCH_BINDINGS: Readonly<Record<DefaultWatchId, WatchBinding>> = {
  local: { kind: 'desk', desk: 'local', templateRank: 0 },
  weather: { kind: 'weather-day', desk: null, templateRank: 1, displayName: WEATHER_DAY_NAME },
  world: { kind: 'desk', desk: 'world', templateRank: 2 },
  culture: { kind: 'desk', desk: 'culture', templateRank: 3 },
  fintech: { kind: 'desk', desk: 'fintech', templateRank: 4 },
  social: { kind: 'desk', desk: 'social', templateRank: 5 },
  tech: { kind: 'desk', desk: 'tech', templateRank: 6 },
  '0': { kind: 'desk', desk: 'music', templateRank: 7 },
  '1': { kind: 'desk', desk: 'ethereum', templateRank: 8 },
  '2': { kind: 'desk', desk: 'markets', templateRank: 9 },
  '3': { kind: 'desk', desk: 'creators', templateRank: 10 },
  '4': { kind: 'desk', desk: 'space', templateRank: 11 },
  solana: { kind: 'desk', desk: 'solana', templateRank: 12 },
};

/** Custom Watches have no retained signal and no template rank (no D term, R3). */
const CUSTOM_BINDING: WatchBinding = { kind: 'sample', desk: null };

/** Promoted Hub signal ids (`hub-meeting-up-next`, `hub-pr-reviews`, …) from `hubSalience.ts`. */
export const HUB_SIGNAL_PREFIX = 'hub-';

/**
 * Hub signals carry their urgency to the engine as Horizon and their freshness as Novelty (see
 * `boardCandidates.ts`); with no desk volume they would otherwise score near zero and land on the
 * shelf on day 0, which would hide a meeting that starts in five minutes.
 */
const HUB_BINDING: WatchBinding = { kind: 'sample', desk: null, origin: 'hub' };

const isDefaultWatchId = (watchId: string): watchId is DefaultWatchId =>
  Object.hasOwn(WATCH_BINDINGS, watchId);

export const isHubSignalId = (watchId: string): boolean => watchId.startsWith(HUB_SIGNAL_PREFIX);

export const bindingFor = (watchId: string): WatchBinding => {
  if (isDefaultWatchId(watchId)) return WATCH_BINDINGS[watchId];
  return isHubSignalId(watchId) ? HUB_BINDING : CUSTOM_BINDING;
};

/** R3: a Watch with no retained signal renders as an honest, labelled sample. Hub signals are live. */
export const isSampleWatch = (watchId: string): boolean => {
  const binding = bindingFor(watchId);
  return binding.kind === 'sample' && binding.origin !== 'hub';
};
