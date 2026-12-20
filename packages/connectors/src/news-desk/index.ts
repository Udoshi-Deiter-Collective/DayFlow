/**
 * News-desk connector: manifest + normalizer for the server-aggregated `/alpha/news` payload, plus
 * the RSS story-marker deriver.
 */
export { NEWS_DESK_MANIFEST } from './manifest.js';
export { storyMarkersFromFeedItems } from './markers.js';
export type { NewsDesk } from './normalize.js';
export { NEWS_DESKS, normalizeNewsDesk } from './normalize.js';
