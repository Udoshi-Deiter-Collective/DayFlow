import { generateKeyPairSync } from 'node:crypto';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import type { AuthContext } from '../auth/sessions.js';
import { decideAlert } from './alerts.js';
import type { MessengerConfig } from './config.js';
import { registerMessengerPushRoutes } from './push-routes.js';
import { createMemoryPushStore } from './push-store.js';
import { isPushEndpoint, type PushFetch } from './web-push.js';

const NOON = Date.parse('2026-12-25T12:00:00Z');
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const prefs = { quietStart: 22 * 60, quietEnd: 7 * 60, timeZone: 'UTC' };
const decide = (over: Partial<Parameters<typeof decideAlert>[0]> = {}) =>
  decideAlert({ now: NOON, isRaised: true, prefs, sent: [], ...over });

describe('message alerts', () => {
  it('pushes nothing for a chat that was not raised (T2)', () => {
    expect(decide({ isRaised: false })).toBe('not_raised');
  });

  it('keeps quiet hours, in the time zone of the person', () => {
    expect(decide({ now: Date.parse('2026-12-25T23:00:00Z') })).toBe('quiet');
    expect(decide({ now: Date.parse('2026-12-25T06:59:00Z') })).toBe('quiet');
    expect(decide({ prefs: { ...prefs, timeZone: 'Pacific/Auckland' } })).toBe('quiet');
  });

  it('bundles within 20 minutes and stops at 3 a day and 12 a week', () => {
    expect(decide({ sent: [NOON - 19 * MINUTE] })).toBe('bundled');
    expect(decide({ sent: [NOON - 2 * HOUR, NOON - HOUR] })).toBe('push');
    expect(decide({ sent: [3, 2, 1].map((h) => NOON - h * HOUR) })).toBe('budget');
    const week = Array.from({ length: 12 }, (_, i) => NOON - (30 + i * 10) * HOUR);
    expect(decide({ sent: week })).toBe('budget');
  });

  it('calls only the push services of browsers', () => {
    expect(isPushEndpoint('https://web.push.apple.com/abc')).toBe(true);
    expect(isPushEndpoint('https://fcm.googleapis.com/fcm/send/abc')).toBe(true);
    for (const bad of [
      'http://fcm.googleapis.com/x',
      'https://fcm.googleapis.com.evil.example/x',
      'https://127.0.0.1/x',
      'https://user@fcm.googleapis.com/x',
      'https://fcm.googleapis.com:8443/x',
    ]) {
      expect(isPushEndpoint(bad)).toBe(false);
    }
  });
});

describe('the push gateway', () => {
  const vapidKey = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey;
  const config = {
    accounts: null,
    push: { vapidKey, subject: 'mailto:ops@example.org', gatewayUrl: 'http://relay/x' },
  } as unknown as MessengerConfig;
  const pushkey = 'k'.repeat(43);

  it('sends a push without any body, whatever Synapse reported', async () => {
    const calls: Parameters<PushFetch>[] = [];
    const store = createMemoryPushStore();
    await store.save({
      ...prefs,
      pushkey,
      accountId: 'a',
      deviceId: 'd',
      endpoint: 'https://fcm.googleapis.com/fcm/send/abc',
    });
    await store.setRaised('a', '!room:localhost', true);
    const app = Fastify();
    registerMessengerPushRoutes(app, {} as AuthContext, {
      config,
      store,
      now: () => NOON,
      fetch: async (...args) => {
        calls.push(args);
        return { status: 201 };
      },
    });
    const answer = await app.inject({
      method: 'POST',
      url: '/_matrix/push/v1/notify',
      payload: {
        notification: {
          event_id: '$e',
          room_id: '!room:localhost',
          sender_display_name: 'Sam',
          room_name: 'Family',
          content: { body: 'secret words' },
          devices: [{ pushkey }, { pushkey: 'unknown' }],
        },
      },
    });
    expect(answer.json()).toEqual({ rejected: ['unknown'] });
    expect(calls).toHaveLength(1);
    const [url, init] = calls[0] as Parameters<PushFetch>;
    expect(init).not.toHaveProperty('body');
    expect(init.headers['Content-Length']).toBe('0');
    expect(JSON.stringify([url, init.headers])).not.toMatch(/Sam|Family|secret|room|\$e/);
    await app.close();
  });
});
