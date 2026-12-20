import { describe, expect, it } from 'vitest';
import { loadConfig } from '../config.js';
import { buildServer } from '../server.js';
import { makeValidTestEnv } from '../test-helpers.js';
import { parseIcsFeed, validatePublicIcsUrl } from './ics-proxy.js';

describe('ICS Calendar Proxy (Phase 5.2 Wave S1 — SSRF guard & VEVENT parsing)', () => {
  it('blocks private, loopback, non-HTTPS, and credentialed URLs', () => {
    expect(validatePublicIcsUrl('http://canvas.university.edu/feed.ics').ok).toBe(false);
    expect(validatePublicIcsUrl('https://127.0.0.1/feed.ics').ok).toBe(false);
    expect(validatePublicIcsUrl('https://169.254.169.254/latest/meta-data').ok).toBe(false);
    expect(validatePublicIcsUrl('https://10.0.0.5/calendar.ics').ok).toBe(false);
    expect(validatePublicIcsUrl('https://user:pass@canvas.university.edu/feed.ics').ok).toBe(false);
    expect(
      validatePublicIcsUrl('https://canvas.university.edu/feeds/calendars/user_abc.ics').ok,
    ).toBe(true);
  });

  it('parses upcoming VEVENT entries and extracts Zoom/Meet links via Relay endpoint', async () => {
    const tomorrow = new Date(Date.now() + 24 * 3600_000);
    const y = tomorrow.getUTCFullYear();
    const m = String(tomorrow.getUTCMonth() + 1).padStart(2, '0');
    const d = String(tomorrow.getUTCDate()).padStart(2, '0');
    const sampleIcs = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'BEGIN:VEVENT',
      'UID:cs101-hw4@canvas.edu',
      'SUMMARY:CS 101 Problem Set 4 Due',
      `DTSTART:${y}${m}${d}T180000Z`,
      `DTEND:${y}${m}${d}T190000Z`,
      'LOCATION:https://zoom.us/j/1234567890',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');

    const direct = parseIcsFeed(sampleIcs, 'Canvas');
    expect(direct).toHaveLength(1);
    expect(direct[0]?.title).toBe('CS 101 Problem Set 4 Due');
    expect(direct[0]?.meetingUrl).toBe('https://zoom.us/j/1234567890');

    const app = await buildServer({
      config: loadConfig(makeValidTestEnv()),
      checkDb: async () => true,
      checkRedis: async () => true,
      icsFetch: async () => new Response(sampleIcs, { status: 200 }),
    });

    const blocked = await app.inject({
      method: 'POST',
      url: '/v1/integrations/ics/fetch',
      payload: { url: 'https://192.168.1.1/private.ics' },
    });
    expect(blocked.statusCode).toBe(400);

    const ok = await app.inject({
      method: 'POST',
      url: '/v1/integrations/ics/fetch',
      payload: { url: 'https://canvas.university.edu/feeds/calendars/user_1.ics', label: 'Canvas' },
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().events).toHaveLength(1);
    expect(ok.json().events[0].feedLabel).toBe('Canvas');
    await app.close();
  });
});
