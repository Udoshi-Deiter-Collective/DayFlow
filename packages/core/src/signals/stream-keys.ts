/**
 * Canonical stream keys — the SINGLE SOURCE of the `streamKey` strings shared by the connectors
 * (which emit them), `DEFAULT_METRIC_DEFS` (which reads them), and the store's retention classing
 * (which buckets them). Phase-2 review WR-01: these three surfaces drifted apart (`weather.temp`
 * vs `weather.temperature`, `solar.daylight` vs `sky.daylightSeconds`, …), silently killing 4 of 6
 * default metrics and the whole high-cadence rollup at runtime. Declaring the keys once in core —
 * the lowest layer, which both `connectors` and `store` already depend on — makes that drift a
 * compile-visible rename instead of a silent runtime mismatch.
 *
 * A stream key names a stream of like signals from one connector; it is NOT a metric id (a metric
 * reads a stream and may derive several metrics from it). Adding a connector means adding its keys
 * here and referencing them from its manifest + normalizer — never re-typing the literal.
 */

/** The canonical stream-key registry, keyed by a stable camelCase alias. */
export const STREAM_KEYS = {
  /** Open-Meteo: current + hourly air temperature (scalar, °C). */
  weatherTemperature: 'weather.temperature',
  /** Open-Meteo: coarse WMO weather-condition code (enum). */
  weatherCode: 'weather.code',
  /** Open-Meteo air quality: PM2.5 (scalar, µg/m³). */
  airPm25: 'air.pm2_5',
  /** Open-Meteo air quality: PM10 (scalar, µg/m³). */
  airPm10: 'air.pm10',
  /** Solar/lunar local ephemeris: the daylight window (interval, sunrise → sunset). */
  skyDaylight: 'sky.daylight',
  /** Solar/lunar local ephemeris: daylight length (duration, ms). */
  skyDaylightSeconds: 'sky.daylightSeconds',
  /** Solar/lunar local ephemeris: coarse moon-phase name (enum). */
  skyMoonPhase: 'sky.moonPhase',
  /** nager.date public holidays: "holiday on this date" (bool). */
  calendarHoliday: 'calendar.holiday',
  /** ICS calendar events (interval, start → end). */
  calendarEvents: 'calendar.events',
  /** RSS/Atom/JSON-Feed items (text — the item title). */
  feedItems: 'feed.items',
  /** News-desk + RSS story markers: one scalar n=1 per unique story (count), dims {desk, publisher}. No text. */
  feedStory: 'feed.story',
} as const;

/** The union of canonical stream-key strings. */
export type StreamKey = (typeof STREAM_KEYS)[keyof typeof STREAM_KEYS];
