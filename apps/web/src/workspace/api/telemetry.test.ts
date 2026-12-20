import { describe, expect, it } from 'vitest';
import type { StorageLike } from '../state/storage';
import { TelemetryClient } from './telemetry';

function memoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

describe('TelemetryClient', () => {
  it('batches events, persists session key, and flushes cleanly', async () => {
    const sent: Array<{
      surface: string;
      sessionKey: string;
      count: number;
      keepalive: boolean | undefined;
    }> = [];
    const storage = memoryStorage();
    const client = new TelemetryClient({
      surface: 'react',
      sessionStorage: storage,
      maxQueue: 5,
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(String(init?.body)) as {
          surface: string;
          sessionKey: string;
          events: unknown[];
        };
        sent.push({
          surface: body.surface,
          sessionKey: body.sessionKey,
          count: body.events.length,
          keepalive: init?.keepalive,
        });
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      },
    });

    client.track('view.open', { route: '/next/overview' });
    client.track('scenario.switch', { scenario: 'work' }, 12.6);
    expect(client.getPendingCount()).toBe(2);

    await client.flush(true);
    expect(client.getPendingCount()).toBe(0);
    expect(sent).toEqual([
      { surface: 'react', sessionKey: client.getSessionKey(), count: 2, keepalive: true },
    ]);

    // Reuse persisted session key across client instances
    const second = new TelemetryClient({ sessionStorage: storage });
    expect(second.getSessionKey()).toBe(client.getSessionKey());
  });

  it('honors server disabled kill-switch', async () => {
    const client = new TelemetryClient({
      sessionStorage: memoryStorage(),
      fetchImpl: async () => new Response(JSON.stringify({ disabled: true }), { status: 200 }),
    });

    client.track('view.open', { route: '/next/orbit' });
    await client.flush();
    expect(client.isDisabled()).toBe(true);

    client.track('view.open', { route: '/next/saved' });
    expect(client.getPendingCount()).toBe(0);
  });
});
