import { type GlanceAgendaItem, makeGlanceId } from './glanceStore';

/**
 * Natural date/time hint parser for Glance tasks and local agenda scheduling.
 * Supports ISO timestamps, relative offsets ("in 2 hours"), day names ("Friday 2pm"),
 * "today"/"tomorrow", and bare clock times ("3:30pm").
 */
export function parseDateTimeHint(
  raw: string,
  fallbackMinutesFromNow = 60,
  nowMs = Date.now(),
): string | null {
  const s = raw.trim();
  if (!s) return null;
  const direct = Date.parse(s);
  if (Number.isFinite(direct) && /^\d{4}-\d{2}-\d{2}/.test(s)) {
    return new Date(direct).toISOString();
  }
  const now = new Date(nowMs);
  const lower = s.toLowerCase();

  const rel =
    /^in\s+(\d+(?:\.\d+)?)\s*(m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days)\b/.exec(
      lower,
    );
  if (rel?.[1] && rel[2]) {
    const n = Number(rel[1]);
    const unit = rel[2];
    const mult = unit.startsWith('d') ? 86_400_000 : unit.startsWith('h') ? 3_600_000 : 60_000;
    return new Date(nowMs + Math.round(n * mult)).toISOString();
  }

  const target = new Date(now.getTime());
  let dayMatched = false;
  if (/\btomorrow\b/.test(lower)) {
    target.setDate(target.getDate() + 1);
    dayMatched = true;
  } else if (/\btoday\b/.test(lower)) {
    dayMatched = true;
  } else {
    const days = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
    const dayIdx = days.findIndex((d) => lower.includes(d) || lower.includes(d.slice(0, 3)));
    if (dayIdx >= 0) {
      let diff = (dayIdx - target.getDay() + 7) % 7;
      if (diff === 0) diff = 7;
      target.setDate(target.getDate() + diff);
      dayMatched = true;
    }
  }

  const timeMatch = /\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/.exec(lower);
  if (timeMatch?.[1] && (timeMatch[2] !== undefined || timeMatch[3])) {
    let h = Number(timeMatch[1]);
    const m = Number(timeMatch[2] ?? 0);
    const ap = timeMatch[3] ?? '';
    if (ap === 'pm' && h < 12) h += 12;
    if (ap === 'am' && h === 12) h = 0;
    if (h >= 0 && h < 24 && m >= 0 && m < 60) {
      target.setHours(h, m, 0, 0);
      if (!dayMatched && target.getTime() <= nowMs) {
        target.setDate(target.getDate() + 1);
      }
      return target.toISOString();
    }
  }

  if (dayMatched) {
    target.setHours(9, 0, 0, 0);
    return target.toISOString();
  }

  if (Number.isFinite(direct)) return new Date(direct).toISOString();
  if (fallbackMinutesFromNow > 0) {
    return new Date(nowMs + fallbackMinutesFromNow * 60_000).toISOString();
  }
  return null;
}

export function formatShortDateTime(isoOrText: string, nowMs = Date.now()): string {
  const ts = Date.parse(isoOrText);
  if (!Number.isFinite(ts)) return isoOrText;
  const d = new Date(ts);
  const now = new Date(nowMs);
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  const tom = new Date(nowMs + 86_400_000);
  const isTomorrow =
    d.getFullYear() === tom.getFullYear() &&
    d.getMonth() === tom.getMonth() &&
    d.getDate() === tom.getDate();
  const timeStr = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (sameDay) return `Today ${timeStr}`;
  if (isTomorrow) return `Tomorrow ${timeStr}`;
  const dateStr = d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
  return `${dateStr} · ${timeStr}`;
}

function parseIcsDate(raw: string): string {
  const val = raw.trim();
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(val);
  if (!m) {
    const parsed = Date.parse(val);
    return Number.isFinite(parsed) ? new Date(parsed).toISOString() : '';
  }
  const [, y, mo, d, h = '09', mi = '00', sc = '00', z] = m;
  if (z) return new Date(`${y}-${mo}-${d}T${h}:${mi}:${sc}Z`).toISOString();
  return new Date(
    Number(y),
    Number(mo) - 1,
    Number(d),
    Number(h),
    Number(mi),
    Number(sc),
  ).toISOString();
}

/**
 * Parses RFC 5545 `.ics` VEVENT entries into local Glance agenda items.
 */
export function parseIcsEvents(icsText: string): GlanceAgendaItem[] {
  const unfolded = icsText.replace(/\r\n?[ \t]/g, '');
  const blocks = unfolded.split(/BEGIN:VEVENT/i).slice(1);
  const out: GlanceAgendaItem[] = [];
  for (const block of blocks) {
    const body = block.split(/END:VEVENT/i)[0] ?? '';
    const getField = (name: string): string => {
      const m = new RegExp(`^${name}(?:;[^:]*)?:(.*)$`, 'im').exec(body);
      return m?.[1] ? m[1].replace(/\\n/g, ' ').replace(/\\,/g, ',').trim() : '';
    };
    const title = getField('SUMMARY');
    const start = parseIcsDate(getField('DTSTART'));
    if (!title || !start) continue;
    const endRaw = getField('DTEND');
    const end = endRaw
      ? parseIcsDate(endRaw)
      : new Date(Date.parse(start) + 60 * 60_000).toISOString();
    const location = getField('LOCATION').slice(0, 140);
    const url = getField('URL');
    out.push({
      id: makeGlanceId('ics'),
      title: title.slice(0, 140),
      when: formatShortDateTime(start),
      start,
      ...(end ? { end } : {}),
      ...(location ? { location } : {}),
      ...(url && /^https:\/\//i.test(url) ? { url } : {}),
      source: 'ics',
    });
  }
  return out.slice(0, 80);
}

function toIcsStamp(iso: string): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return '';
  return d
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}Z$/, 'Z');
}

function escIcs(v: string): string {
  return v
    .replaceAll('\\', '\\\\')
    .replaceAll(',', '\\,')
    .replaceAll(';', '\\;')
    .replace(/\r?\n/g, '\\n');
}

/**
 * Exports Glance agenda items to a standards-compliant RFC 5545 `.ics` file string.
 */
export function exportIcsEvents(events: readonly GlanceAgendaItem[]): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//DayFlow//Glance Personal Assistant//EN',
  ];
  const nowStamp = toIcsStamp(new Date().toISOString());
  for (const ev of events) {
    const startIso = ev.start ?? parseDateTimeHint(ev.when, 0) ?? '';
    const dtStart = startIso ? toIcsStamp(startIso) : '';
    if (!dtStart) continue;
    const endIso =
      ev.end ??
      (Number.isFinite(Date.parse(startIso))
        ? new Date(Date.parse(startIso) + 3600_000).toISOString()
        : '');
    const dtEnd = endIso ? toIcsStamp(endIso) : dtStart;
    lines.push(
      'BEGIN:VEVENT',
      `UID:${escIcs(ev.id)}@dayflow`,
      `DTSTAMP:${nowStamp}`,
      `DTSTART:${dtStart}`,
      `DTEND:${dtEnd}`,
      `SUMMARY:${escIcs(ev.title)}`,
    );
    if (ev.location) lines.push(`LOCATION:${escIcs(ev.location)}`);
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return `${lines.join('\r\n')}\r\n`;
}

export function downloadIcsEvents(events: readonly GlanceAgendaItem[]): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return;
  const ics = exportIcsEvents(events);
  const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'dayflow-agenda.ics';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
