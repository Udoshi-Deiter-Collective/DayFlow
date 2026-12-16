/**
 * LivePreview (D-02) — the ADDITIVE live-data section of the gallery.
 *
 * It binds the always-available offline local stream `sky.daylight` from the Phase-2 store host and
 * feeds it into a real form specimen (an arc-meter of today's daylight length against a 24-hour
 * range), proving forms-on-real-data early. It is explicitly marked additive: a visible badge says
 * it is NOT part of the regression matrix. The matrix/axe gate (Plan 04) screenshots the deterministic
 * fixture specimens, never this section — so the gate never depends on network/store state (T-03-11).
 *
 * `sky.daylight` is the offline solar/lunar ephemeris stream the a11y spec relies on: it lands rows
 * locally with no network. If the store is still loading, errored, or the stream is absent, this
 * renders a graceful empty/loading line — it must never throw or render a misleading empty form.
 */

import type { SignalValue } from '@widgethub/core';
import type { ArcMeterInput } from '@widgethub/forms';
import { computeDisplayState } from '@widgethub/forms';
import type { JSX } from 'react';
import { useStoreHost } from '../inspector/useStoreHost.js';
import { FORM_BUILDERS, TWIN_PROJECTORS } from './builders.js';
import { FormRenderer } from './FormRenderer.js';
import { TableTwinView } from './TableTwinView.js';

/** The offline-always stream this additive section binds (D-02). */
const LIVE_STREAM_KEY = 'sky.daylight';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Project the `sky.daylight` interval (sunrise → sunset ISO instants) into hours of daylight. Returns
 * null when the value is not the expected interval shape — the section then shows its empty state.
 */
function daylightHours(value: SignalValue): number | null {
  if (value.kind !== 'interval') return null;
  const start = Date.parse(value.startsAt);
  const end = Date.parse(value.endsAt);
  if (!Number.isNaN(start) && !Number.isNaN(end) && end > start) {
    return Math.round(((end - start) / (60 * 60 * 1000)) * 100) / 100;
  }
  return null;
}

export function LivePreview(): JSX.Element {
  const host = useStoreHost();
  const live = host.streams.find((s) => s.streamKey === LIVE_STREAM_KEY);
  const hours = live !== undefined ? daylightHours(live.latest.value) : null;

  let body: JSX.Element;
  if (host.loading) {
    body = (
      <p className="gallery-live__empty" data-testid="live-loading">
        Starting your device&apos;s signal store and fetching the local sky ephemeris…
      </p>
    );
  } else if (live === undefined || hours === null) {
    body = (
      <p className="gallery-live__empty" data-testid="live-empty">
        No <code>sky.daylight</code> signal yet — this additive section fills in once the offline
        solar ephemeris lands. The regression matrix does not depend on it.
      </p>
    );
  } else {
    // Real signal → a real ArcMeterInput. The arc-meter renders via the peer's builder once it is
    // importable; until then the lossless twin still proves the live value flows into a form input.
    const input: ArcMeterInput = {
      label: 'Daylight today',
      unit: 'h',
      value: hours,
      min: 0,
      max: 24,
      comparator: { kind: 'normative', band: [8, 16], label: 'Typical range' },
    };
    // The live value is current by construction (just read from the store) — a current display state.
    const display = computeDisplayState({
      observedAtMs: Date.parse(live.latest.observedAt),
      cadenceMs: DAY_MS,
      confidence: live.latest.confidence,
      inSegmentObs: live.count,
      nowMs: host.nowMs,
    });
    const tree =
      FORM_BUILDERS.arcMeter !== undefined
        ? FORM_BUILDERS.arcMeter(input, 'primary', display)
        : null;
    // Builder pending (same wave): the unit-tested lossless twin carries the real value so the
    // section is never an empty-looking form. The registry entry is optional per its type, so guard
    // for undefined and fall back to the empty line rather than crash.
    const liveTwin = TWIN_PROJECTORS.arcMeter?.(input, display);
    body =
      tree !== null ? (
        <FormRenderer tree={tree} />
      ) : liveTwin !== undefined ? (
        <TableTwinView model={liveTwin} />
      ) : (
        <p className="gallery-live__empty" data-testid="live-empty">
          No <code>sky.daylight</code> signal yet — this additive section fills in once the offline
          solar ephemeris lands. The regression matrix does not depend on it.
        </p>
      );
  }

  return (
    <section className="gallery-live" aria-labelledby="gallery-live-heading">
      <h2 id="gallery-live-heading">Live — forms on real data</h2>
      <p className="gallery-live__badge" data-testid="live-badge">
        Live — from your device&apos;s signal store; not part of the regression matrix
      </p>
      {body}
    </section>
  );
}
