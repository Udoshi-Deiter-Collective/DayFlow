/**
 * StreamsTable (D-03) — a plain HTML <table> of the signal streams in the store, one row per
 * streamKey, sorted by key. Columns: Stream | Count | Latest value | observedAt age | ingestedAt age
 * | Connector | Confidence. No charting library, no nine-forms dependency (ADR-0006/0009) — the
 * inspector shows the raw numbers/strings the form grammar will later encode.
 *
 * Empty state: a fresh store before the first poll shows a guiding line, never a blank table.
 * All colour comes from `--df-*` tokens via inspector.css (className only, no inline colours).
 */

import type { JSX } from 'react';
import { formatAge, formatConfidence, formatValue } from './format.js';
import type { StreamSummary } from './useStoreHost.js';

export interface StreamsTableProps {
  readonly streams: readonly StreamSummary[];
  readonly nowMs: number;
}

export function StreamsTable({ streams, nowMs }: StreamsTableProps): JSX.Element {
  if (streams.length === 0) {
    return (
      <p className="inspector-empty" data-testid="streams-empty">
        No signals yet — add a source or wait for the day-0 defaults to fetch.
      </p>
    );
  }

  return (
    <table className="inspector-table" data-testid="streams-table">
      <caption className="inspector-table__caption">
        Signal streams — one row per stream key, sorted by key.
      </caption>
      <thead>
        <tr>
          <th scope="col">Stream</th>
          <th scope="col">Count</th>
          <th scope="col">Latest value</th>
          <th scope="col">observedAt</th>
          <th scope="col">ingestedAt</th>
          <th scope="col">Connector</th>
          <th scope="col">Confidence</th>
        </tr>
      </thead>
      <tbody>
        {streams.map((s) => {
          const observedMs = Date.parse(s.latest.observedAt);
          const ingestedMs = Date.parse(s.latest.ingestedAt);
          return (
            <tr key={s.streamKey} data-testid={`stream-row-${s.streamKey}`}>
              <td className="inspector-table__key">{s.streamKey}</td>
              <td className="inspector-table__num">{s.count}</td>
              <td>{formatValue(s.latest.value, s.latest.unit)}</td>
              <td className="inspector-table__age">
                {Number.isNaN(observedMs) ? '—' : formatAge(observedMs, nowMs)}
              </td>
              <td className="inspector-table__age">
                {Number.isNaN(ingestedMs) ? '—' : formatAge(ingestedMs, nowMs)}
              </td>
              <td>{s.connector}</td>
              <td className="inspector-table__num">{formatConfidence(s.latest.confidence)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
