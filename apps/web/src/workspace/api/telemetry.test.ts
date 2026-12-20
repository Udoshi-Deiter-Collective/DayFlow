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

describe('TelemetryClient (Wave 8A guest privacy & redaction)', () => {
  it('suppresses all telemetry and sends zero requests in guest mode', async () => {
    let fetchCalls = 0;
    const client = new TelemetryClient({
      surface: 'react',
      sessionStorage: memoryStorage(),
      getAccessToken: () => null,
      fetchImpl: async () => {
        fetchCalls += 1;
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      },
    });

    client.track('session.start', { route: '/overview' });
    client.track('view.open', { route: '/orbit' });
    expect(client.getPendingCount()).toBe(0);
    await client.flush(false);
    expect(fetchCalls).toBe(0);
  });

  it('batches authenticated events, strips query/fragment tokens from routes, and drops queued events on sign-out', async () => {
    const sent: Array<{
      surface: string;
      sessionKey: string;
      routes: string[];
      keepalive: boolean | undefined;
    }> = [];
    const storage = memoryStorage();
    let token: string | null = 'live-jwt-token';
    const client = new TelemetryClient({
      surface: 'react',
      sessionStorage: storage,
      getAccessToken: () => token,
      maxQueue: 5,
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(String(init?.body)) as {
          surface: string;
          sessionKey: string;
          events: Array<{ metadata?: { route?: string } }>;
        };
        sent.push({
          surface: body.surface,
          sessionKey: body.sessionKey,
          routes: body.events.map((e) => e.metadata?.route ?? ''),
          keepalive: init?.keepalive,
        });
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      },
    });

    client.track('view.open', { route: '/login#welcome?token=secret-magic-link' });
    client.track('scenario.switch', { route: '/overview?oauth=ok', scenario: 'work' }, 12.6);
    expect(client.getPendingCount()).toBe(2);

    await client.flush(true);
    expect(client.getPendingCount()).toBe(0);
    expect(sent).toEqual([
      {
        surface: 'react',
        sessionKey: client.getSessionKey(),
        routes: ['/login', '/overview'],
        keepalive: true,
      },
    ]);

    // Queue an event, then transition to guest mode — queued events must drop without sending.
    client.track('view.open', { route: '/saved' });
    expect(client.getPendingCount()).toBe(1);
    token = null;
    client.configureAuth(() => token);
    expect(client.getPendingCount()).toBe(0);
    await client.flush(false);
    expect(sent).toHaveLength(1);

    // Reuse persisted session key across client instances
    const second = new TelemetryClient({ sessionStorage: storage });
    expect(second.getSessionKey()).toBe(client.getSessionKey());
  });

  it('honors server disabled kill-switch', async () => {
    const client = new TelemetryClient({
      sessionStorage: memoryStorage(),
      getAccessToken: () => 'live-jwt-token',
      fetchImpl: async () => new Response(JSON.stringify({ disabled: true }), { status: 200 }),
    });

    client.track('view.open', { route: '/orbit' });
    await client.flush();
    expect(client.isDisabled()).toBe(true);

    client.track('view.open', { route: '/saved' });
    expect(client.getPendingCount()).toBe(0);
  });
});
