import { object } from './support.js';

/** To compare what people see. */

/** Without what must differ between two pairs of people: IDs, times and tokens. */
export function withoutIds(value: unknown, names: ReadonlyMap<string, string>): unknown {
  const named = [...names].reduce(
    (json, [id, name]) => json.replaceAll(id, name),
    JSON.stringify(value),
  );
  const blind = named
    .replace(/\$[\w-]{43}/g, '$event')
    // Of the made-up messages.
    .replace(/"(ciphertext|device_id|sender_key|session_id)":"[0-9a-f-]{36}"/g, '"$1":""')
    .replace(/"(age|origin_server_ts|ts)":\d+/g, '"$1":0')
    .replace(/"(next_batch|prev_batch|start|end|transaction_id|updatedAt)":"[^"]+"/g, '"$1":""');
  return sorted(JSON.parse(blind));
}
/** The order of keys, and of the state events in a sync, means nothing. */
function sorted(value: unknown, key = ''): unknown {
  if (Array.isArray(value)) {
    const items = value.map((item) => sorted(item));
    const isState = items.every((item) => 'state_key' in object(item));
    return isState || key === 'joined_rooms'
      ? items.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))
      : items;
  }
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(
    Object.entries(value)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, item]) => [name, sorted(item, name)]),
  );
}

/** Synapse answers a repeated sync from its cache for minutes. Another waiting time is a new question. */
let syncs = 0;
export const freshSync = (more: string): string => {
  syncs += 1;
  return `sync?timeout=${syncs}${more}`;
};
