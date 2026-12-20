import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { type AuthContext, authenticateRequest } from '../auth/sessions.js';

export type IcsFetch = typeof fetch;

const icsFetchSchema = z.object({
  url: z.string().trim().min(10).max(2048),
  label: z.string().trim().max(80).optional(),
});

const MAX_ICS_BYTES = 1_500_000;

export interface ParsedIcsEvent {
  readonly id: string;
  readonly title: string;
  readonly start: string;
  readonly end: string;
  readonly allDay: boolean;
  readonly location: string;
  readonly url: string;
  readonly meetingUrl: string;
  readonly source: 'ics';
  readonly feedLabel: string;
}

/**
 * Strict SSRF guard for user-supplied `.ics` calendar URLs (Canvas, Blackboard, Moodle, Outlook).
 * Allows public `https://` hosts only; rejects loopback, RFC1918, link-local, IPv6 ULA,
 * credentials in URL, and non-standard ports.
 */
export function validatePublicIcsUrl(
  raw: string,
): { ok: true; url: URL } | { ok: false; error: string } {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return { ok: false, error: 'Invalid calendar URL.' };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'Calendar feed URL must use https://.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Calendar feed URL must not include embedded credentials.' };
  }
  if (parsed.port && parsed.port !== '443' && parsed.port !== '8443') {
    return { ok: false, error: 'Calendar feed URL must use standard HTTPS ports.' };
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    !host ||
    !host.includes('.') ||
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return { ok: false, error: 'Private or local network hosts are not allowed.' };
  }
  if (
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^0\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
    host === '::1' ||
    /^f[cd][0-9a-f]{2}:/i.test(host) ||
    /^fe80:/i.test(host)
  ) {
    return { ok: false, error: 'Private IP ranges are blocked.' };
  }
  return { ok: true, url: parsed };
}

function unescapeIcsText(raw: string): string {
  return raw
    .replace(/\\n/gi, ' ')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\')
    .trim();
}

function parseIcsDate(raw: string): { iso: string; allDay: boolean } | null {
  const value = raw.trim();
  // YYYYMMDD (all-day)
  if (/^\d{8}$/.test(value)) {
    const y = value.slice(0, 4);
    const m = value.slice(4, 6);
    const d = value.slice(6, 8);
    return { iso: `${y}-${m}-${d}`, allDay: true };
  }
  // YYYYMMDDTHHMMSS[Z]
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/.exec(value);
  if (!m) return null;
  const iso = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}${m[7] || 'Z'}`;
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return null;
  return { iso: new Date(ts).toISOString(), allDay: false };
}

function extractMeetingLink(...texts: string[]): string {
  for (const raw of texts) {
    const match = raw.match(
      /https:\/\/(?:meet\.google\.com\/[a-z0-9-]+|(?:[a-z0-9-]+\.)?zoom\.us\/[jw]\/[^\s<>"']+|teams\.microsoft\.com\/l\/meetup-join\/[^\s<>"']+|webex\.com\/[^\s<>"']+)/i,
    );
    if (match?.[0]) return match[0];
  }
  return '';
}

/**
 * Lightweight, bounded VEVENT parser for Canvas/Blackboard/Moodle/Outlook `.ics` feeds.
 * Returns events within [-24h, +30d] sorted chronologically.
 */
export function parseIcsFeed(
  rawText: string,
  feedLabel: string,
  nowMs = Date.now(),
): ParsedIcsEvent[] {
  // Unfold RFC 5545 folded lines (CRLF + single space/tab)
  const unfolded = rawText.replace(/\r?\n[ \t]/g, '');
  const lines = unfolded.split(/\r?\n/);

  const events: ParsedIcsEvent[] = [];
  let inEvent = false;
  let uid = '';
  let summary = '';
  let dtStart = '';
  let dtEnd = '';
  let location = '';
  let url = '';
  let description = '';

  const minMs = nowMs - 24 * 3600_000;
  const maxMs = nowMs + 30 * 24 * 3600_000;

  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') {
      inEvent = true;
      uid = '';
      summary = '';
      dtStart = '';
      dtEnd = '';
      location = '';
      url = '';
      description = '';
      continue;
    }
    if (line === 'END:VEVENT' && inEvent) {
      inEvent = false;
      const startParsed = parseIcsDate(dtStart);
      if (startParsed) {
        const startMs = Date.parse(startParsed.iso);
        if (Number.isFinite(startMs) && startMs >= minMs && startMs <= maxMs) {
          const endParsed = parseIcsDate(dtEnd);
          const cleanLoc = unescapeIcsText(location).slice(0, 160);
          const cleanDesc = unescapeIcsText(description).slice(0, 320);
          const cleanUrl = /^https:\/\//i.test(url.trim()) ? url.trim() : '';
          events.push({
            id: uid || `ics-${events.length}-${startParsed.iso}`,
            title: unescapeIcsText(summary).slice(0, 180) || 'Calendar event',
            start: startParsed.iso,
            end: endParsed?.iso ?? startParsed.iso,
            allDay: startParsed.allDay,
            location: cleanLoc,
            url: cleanUrl,
            meetingUrl: extractMeetingLink(cleanUrl, cleanLoc, cleanDesc),
            source: 'ics',
            feedLabel,
          });
        }
      }
      if (events.length >= 60) break;
      continue;
    }
    if (!inEvent) continue;

    const colon = line.indexOf(':');
    if (colon === -1) continue;
    const keyPart = line.slice(0, colon).split(';')[0]?.toUpperCase() ?? '';
    const val = line.slice(colon + 1);
    if (keyPart === 'UID') uid = val.trim().slice(0, 120);
    else if (keyPart === 'SUMMARY') summary = val;
    else if (keyPart === 'DTSTART') dtStart = val;
    else if (keyPart === 'DTEND') dtEnd = val;
    else if (keyPart === 'LOCATION') location = val;
    else if (keyPart === 'URL') url = val;
    else if (keyPart === 'DESCRIPTION') description = val;
  }

  events.sort((a, b) => a.start.localeCompare(b.start));
  return events.slice(0, 35);
}

export function registerIcsProxyRoutes(
  app: FastifyInstance,
  ctx: AuthContext,
  fetchFn: IcsFetch = fetch,
): void {
  app.post(
    '/v1/integrations/ics/fetch',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (request, reply) => {
      // Allow authenticated users (or optional guest preview when Relay is reachable).
      if (request.headers.authorization?.startsWith('Bearer ')) {
        const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
        if (!principal) return;
      }

      const parsedBody = icsFetchSchema.safeParse(request.body);
      if (!parsedBody.success) {
        return reply.code(400).send({
          error: {
            code: 'INVALID_ICS_URL',
            message: parsedBody.error.issues[0]?.message ?? 'Invalid ICS URL.',
          },
        });
      }

      const validated = validatePublicIcsUrl(parsedBody.data.url);
      if (!validated.ok) {
        return reply.code(400).send({
          error: { code: 'BLOCKED_ICS_URL', message: validated.error },
        });
      }

      try {
        const res = await fetchFn(validated.url.href, {
          headers: {
            'User-Agent': 'DayFlow Calendar Reader/1.0',
            Accept: 'text/calendar, text/plain',
          },
          signal: AbortSignal.timeout(8_000),
        });
        if (!res.ok) {
          return reply.code(502).send({
            error: {
              code: 'ICS_UPSTREAM_ERROR',
              message: `Calendar feed returned HTTP ${res.status}.`,
            },
          });
        }
        const raw = await res.text();
        if (raw.length > MAX_ICS_BYTES) {
          return reply.code(413).send({
            error: { code: 'ICS_TOO_LARGE', message: 'Calendar feed exceeds 1.5 MB limit.' },
          });
        }
        const label = parsedBody.data.label || validated.url.hostname;
        const events = parseIcsFeed(raw, label);
        return reply.code(200).send({ label, events });
      } catch {
        return reply.code(502).send({
          error: { code: 'ICS_FETCH_FAILED', message: 'Could not reach calendar feed.' },
        });
      }
    },
  );
}
