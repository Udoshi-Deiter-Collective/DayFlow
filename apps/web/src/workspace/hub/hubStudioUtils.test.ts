import { describe, expect, it } from 'vitest';
import type { HubCalendarEvent, HubEmailItem } from './hubApi';
import {
  buildProviderComposeUrl,
  buildSandboxedEmailDocument,
  classifyEmail,
  computeOverlappingColumns,
  extractMeetingLinkFromText,
  formatAttachmentSize,
  formatCountdown,
  getMonthGridDays,
  getWeekDays,
  parseSender,
  renderReactEmailHtml,
  renderReactEmailPlainText,
  sanitizeEmailHtml,
  sanitizeRichEmailHtml,
  suggestFreeTimeSlots,
} from './hubStudioUtils';

describe('Hub Mail & Calendar Studio utilities', () => {
  it('parses senders into deterministic monograms and categorical slots 1..8', () => {
    const a = parseSender('Maya Lin <maya@dayflow.app>');
    expect(a.name).toBe('Maya Lin');
    expect(a.email).toBe('maya@dayflow.app');
    expect(a.initials).toBe('ML');
    expect(a.colorSlot).toBeGreaterThanOrEqual(1);
    expect(a.colorSlot).toBeLessThanOrEqual(8);

    const b = parseSender('ops-alerts@acme.io');
    expect(b.email).toBe('ops-alerts@acme.io');
    expect(b.initials).toBe('OA');
  });

  it('classifies emails into meetings, action, updates, and priority buckets', () => {
    const base: HubEmailItem = {
      id: '1',
      from: 'Alex <alex@company.com>',
      subject: 'Hello',
      date: '2026-12-21T12:00:00Z',
      snippet: 'Checking in',
      source: 'gmail',
      url: 'https://mail.google.com/',
    };
    expect(classifyEmail(base)).toBe('priority');
    expect(classifyEmail({ ...base, subject: 'Updated invitation: Sprint Review' })).toBe(
      'meetings',
    );
    expect(classifyEmail({ ...base, subject: 'Action required: Approve Q1 invoice' })).toBe(
      'action',
    );
    expect(classifyEmail({ ...base, hasUnsubscribe: true, subject: 'Weekly Digest' })).toBe(
      'updates',
    );
  });

  it('sanitizes unsafe HTML elements and builds React-Email HTML + plain text + compose links', () => {
    const dirty =
      '<p onclick="alert(1)">Hello</p><script>evil()</script><a href="javascript:alert(2)">Bad</a><a href="https://dayflow.app">Good</a>';
    const clean = sanitizeEmailHtml(dirty);
    expect(clean).not.toContain('<script');
    expect(clean).not.toContain('onclick');
    expect(clean).not.toContain('javascript:');
    expect(clean).toContain('Hello');

    const draft = {
      provider: 'gmail' as const,
      to: 'team@dayflow.app',
      subject: 'Launch Recap',
      preheader: 'Summary inside',
      template: 'clean-note' as const,
      heading: 'Launch Recap',
      body: 'Everything shipped smoothly.',
      ctaLabel: 'Open dashboard',
      ctaUrl: 'https://dayflow.app/hub',
      signature: 'Best,\nAlex',
    };
    const html = renderReactEmailHtml(draft);
    expect(html).toContain('<!doctype html>');
    expect(html).toContain('Launch Recap');
    expect(html).toContain('Open dashboard');
    expect(html).toContain('https://dayflow.app/hub');

    const plain = renderReactEmailPlainText(draft);
    expect(plain).toContain('Launch Recap');
    expect(plain).toContain('Open dashboard: https://dayflow.app/hub');

    const gmailUrl = buildProviderComposeUrl('gmail', draft);
    expect(gmailUrl).toContain('mail.google.com/mail/?view=cm');
    expect(gmailUrl).toContain('to=team%40dayflow.app');

    const outlookUrl = buildProviderComposeUrl('outlook', draft);
    expect(outlookUrl).toContain('outlook.office.com/mail/deeplink/compose');
  });

  it('preserves rich HTML styles in sandboxed iframe docs while stripping scripts and blocking remote images on demand', () => {
    const rich =
      '<style>@import url(https://evil.example/a.css); .btn { padding: 12px; }</style><div style="padding:16px"><a class="btn" href="https://dayflow.app" onclick="steal()">Open</a><img src="https://cdn.example/banner.png" /><script>alert(1)</script></div>';

    const withImages = sanitizeRichEmailHtml(rich, { allowRemoteImages: true });
    expect(withImages.styles).toContain('.btn');
    expect(withImages.styles).not.toContain('@import');
    expect(withImages.html).toContain('style="padding:16px"');
    expect(withImages.html).not.toContain('<script');
    expect(withImages.html).not.toContain('onclick');
    expect(withImages.blockedRemoteImages).toBe(0);

    const noImages = buildSandboxedEmailDocument(rich, {
      allowRemoteImages: false,
      surface: 'paper',
    });
    expect(noImages.blockedRemoteImages).toBe(1);
    expect(noImages.srcDoc).toContain("default-src 'none'");
    expect(noImages.srcDoc).toContain('img-src data:');
    expect(formatAttachmentSize(1536)).toBe('1.5 KB');
  });

  it('computes month/week grids, overlapping event columns, countdowns, and free slots', () => {
    const anchor = new Date(2026, 11, 21, 9, 0, 0); // Mon Dec 21, 2026
    expect(getMonthGridDays(anchor)).toHaveLength(42);
    expect(getWeekDays(anchor)).toHaveLength(7);

    const day = new Date(2026, 11, 21);
    const evA: HubCalendarEvent = {
      id: 'a',
      title: 'Sync A',
      start: new Date(2026, 11, 21, 10, 0).toISOString(),
      end: new Date(2026, 11, 21, 11, 0).toISOString(),
      allDay: false,
      location: '',
      url: '',
      meetingUrl: '',
      source: 'google',
    };
    const evB: HubCalendarEvent = {
      id: 'b',
      title: 'Sync B',
      start: new Date(2026, 11, 21, 10, 30).toISOString(),
      end: new Date(2026, 11, 21, 11, 30).toISOString(),
      allDay: false,
      location: '',
      url: '',
      meetingUrl: '',
      source: 'microsoft',
    };
    const positioned = computeOverlappingColumns([evA, evB], day);
    expect(positioned).toHaveLength(2);
    expect(positioned[0]?.colCount).toBe(2);
    expect(positioned[1]?.colCount).toBe(2);
    expect(positioned[0]?.colIndex).not.toBe(positioned[1]?.colIndex);

    expect(
      formatCountdown(
        '2026-12-21T10:15:00Z',
        '2026-12-21T11:00:00Z',
        Date.parse('2026-12-21T10:00:00Z'),
      ),
    ).toBe('In 15 min');

    expect(
      extractMeetingLinkFromText('Join us at https://meet.google.com/abc-defg-hij today'),
    ).toBe('https://meet.google.com/abc-defg-hij');

    const slots = suggestFreeTimeSlots([evA, evB], 3, new Date(2026, 11, 21, 8, 0));
    expect(slots).toHaveLength(3);
    expect(slots.every((s) => s.startIso !== evA.start)).toBe(true);
  });
});
