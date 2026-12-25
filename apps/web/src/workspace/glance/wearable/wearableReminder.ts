/** Turns what was said about time into one date and time, or into a question. Never into a guess. */

import type { HubCalendarEvent } from '../../hub/hubApi';
import type { SpokenDueSpec, WearableClarificationOption } from './wearableContract';
import { momentsAt, wallClock } from './wearableDates';

export interface ReminderQuestion {
  readonly kind: 'ask';
  /** Holds no title of an event while `redacted` is set. */
  readonly prompt: string;
  readonly options: readonly WearableClarificationOption[];
  /** What is known so far; the answer completes it. */
  readonly due: SpokenDueSpec;
}

export type ReminderResolution =
  | {
      readonly kind: 'ready';
      readonly date: string | null;
      readonly time: string | null;
      readonly note?: string;
      readonly speakNote?: boolean;
    }
  | ReminderQuestion
  | { readonly kind: 'unavailable'; readonly spoken: string };

export interface ReminderContext {
  readonly events: readonly HubCalendarEvent[];
  readonly calendarAvailable: boolean;
  readonly nowMs: number;
  readonly timeZone: string;
  readonly locale: string;
  readonly redacted: boolean;
}

const NO_DATE: WearableClarificationOption = {
  id: 'none',
  label: 'Save without a date',
  spokenLabel: 'no date',
  value: {},
  due: { kind: 'none' },
};
const WHEN = 'When should I remind you? Say a day and a time.';

const asDate = (date: string, time = '12:00'): Date => new Date(`${date}T${time}:00Z`);
export const dayLabel = (date: string, locale: string): string =>
  new Intl.DateTimeFormat(locale, {
    timeZone: 'UTC',
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  }).format(asDate(date));
export const timeLabel = (time: string, locale: string): string =>
  new Intl.DateTimeFormat(locale, { timeZone: 'UTC', hour: 'numeric', minute: '2-digit' }).format(
    asDate('2000-01-01', time),
  );

const plusDays = (date: string, days: number): string =>
  new Date(asDate(date).getTime() + days * 86_400_000).toISOString().slice(0, 10);

const words = (text: string): readonly string[] =>
  text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 1 && !['the', 'my', 'our', 'with', 'next'].includes(w));

const matchesHint = (event: HubCalendarEvent, hint: string): boolean => {
  const title = words(event.title);
  const asked = words(hint);
  return asked.length > 0 && asked.every((w) => title.some((t) => t.startsWith(w)));
};

const beforeEvent = (
  due: Extract<SpokenDueSpec, { kind: 'relative_to_event' }>,
  c: ReminderContext,
): ReminderResolution => {
  if (!c.calendarAvailable) {
    return {
      kind: 'unavailable',
      spoken: 'Your calendar could not be read, so nothing was saved. Give me a day and a time.',
    };
  }
  const ahead = c.events.filter((e) => Date.parse(e.start) > c.nowMs);
  const { eventId, eventHint } = due;
  const fits =
    eventId !== undefined
      ? ahead.filter((e) => e.id === eventId)
      : eventHint !== undefined
        ? ahead.filter((e) => matchesHint(e, eventHint))
        : ahead.slice(0, 1);
  const [event] = fits;
  if (event === undefined && ahead.length === 0) {
    return {
      kind: 'unavailable',
      spoken: 'I found no upcoming event, so nothing was saved. Give me a day and a time.',
    };
  }
  if (event === undefined || fits.length > 1) {
    const label = (e: HubCalendarEvent): string => {
      const { date, time } = wallClock(Date.parse(e.start), c.timeZone);
      return `${dayLabel(date, c.locale)}, ${timeLabel(time, c.locale)}`;
    };
    return {
      kind: 'ask',
      prompt: event === undefined ? 'I found no such event. Which one?' : 'Which event?',
      options: (event === undefined ? ahead : fits).slice(0, 3).map((e) => ({
        id: e.id,
        label: `${label(e)} · ${e.title}`,
        spokenLabel: c.redacted ? label(e) : e.title,
        value: { eventId: e.id },
        due: { kind: 'relative_to_event', minutesBefore: due.minutesBefore, eventId: e.id },
      })),
      due,
    };
  }
  const at = atMoment(Date.parse(event.start) - due.minutesBefore * 60_000, due, c);
  return at.kind === 'ready'
    ? {
        ...at,
        note: 'This time is fixed. It does not move when the meeting does.',
        speakNote: true,
      }
    : at;
};

/** Tasks keep a date and a time, so a moment has to be found again from those two alone. */
const atMoment = (ms: number, due: SpokenDueSpec, c: ReminderContext): ReminderResolution => {
  const ask = (prompt: string): ReminderResolution => ({
    kind: 'ask',
    prompt,
    options: [NO_DATE],
    due: { kind: 'unclear', phrase: due.kind },
  });
  if (ms <= c.nowMs) return ask(`That time has passed. ${WHEN}`);
  const { date, time } = wallClock(ms, c.timeZone);
  const first = momentsAt(date, time, c.timeZone)[0];
  return first !== undefined && first < ms - 60_000
    ? ask(`The clocks go back, so ${timeLabel(time, c.locale)} comes twice. ${WHEN}`)
    : { kind: 'ready', date, time };
};

const onClock = (
  due: Extract<SpokenDueSpec, { kind: 'wall_clock' }>,
  c: ReminderContext,
): ReminderResolution => {
  const { ambiguousHour, dateChoices, ...plain } = due;
  if (dateChoices !== undefined && dateChoices.length > 1) {
    const { dateChoices: _choices, ...rest } = due;
    const labels = dateChoices.map((date) => dayLabel(date, c.locale));
    return {
      kind: 'ask',
      prompt: `${labels.join(' or ')}?`,
      options: dateChoices.map((date, i) => ({
        id: date,
        label: labels[i] ?? date,
        spokenLabel: labels[i] ?? date,
        value: { date },
        due: { ...rest, date },
      })),
      due,
    };
  }
  if (due.time !== null && ambiguousHour !== undefined) {
    const minute = due.time.slice(3);
    const half = (id: 'am' | 'pm'): WearableClarificationOption => {
      const hour = (ambiguousHour % 12) + (id === 'pm' ? 12 : 0);
      const time = `${String(hour).padStart(2, '0')}:${minute}`;
      const label = timeLabel(time, 'en-US');
      return {
        id,
        label:
          time === '12:00' ? `${label} (noon)` : time === '00:00' ? `${label} (midnight)` : label,
        spokenLabel: label,
        value: { time },
        due: { ...plain, time },
      };
    };
    const options = [half('am'), half('pm')];
    return {
      kind: 'ask',
      prompt: `${options.map((o) => o.spokenLabel).join(' or ')}?`,
      options,
      due,
    };
  }

  const today = wallClock(c.nowMs, c.timeZone).date;
  if (due.time === null) {
    return due.date < today
      ? {
          kind: 'ask',
          prompt: `That day has passed. ${WHEN}`,
          options: [NO_DATE],
          due: { kind: 'unclear', phrase: due.date },
        }
      : { kind: 'ready', date: due.date, time: null };
  }

  const at = (date: string, time: string): WearableClarificationOption => {
    const label = `${dayLabel(date, c.locale)}, ${timeLabel(time, c.locale)}`;
    return {
      id: `${date} ${time}`,
      label,
      spokenLabel: label,
      value: { date, time },
      due: { kind: 'wall_clock', date, time, dateSaid: true },
    };
  };
  const moments = momentsAt(due.date, due.time, c.timeZone);
  const [first] = moments;
  if (first === undefined) {
    const later = `${String(Number(due.time.slice(0, 2)) + 1).padStart(2, '0')}${due.time.slice(2)}`;
    return {
      kind: 'ask',
      prompt: `The clocks skip ${timeLabel(due.time, c.locale)} that day. ${timeLabel(later, c.locale)} instead?`,
      options: [at(due.date, later), NO_DATE],
      due,
    };
  }
  if (first <= c.nowMs) {
    const tomorrow = plusDays(today, 1);
    return {
      kind: 'ask',
      prompt: `${timeLabel(due.time, c.locale)} has passed. Tomorrow instead, or when?`,
      options: [at(tomorrow, due.time), NO_DATE],
      due,
    };
  }
  return {
    kind: 'ready',
    date: due.date,
    time: due.time,
    ...(moments.length > 1
      ? {
          note: `The clocks go back that day, so ${timeLabel(due.time, c.locale)} comes twice. The reminder comes the first time.`,
        }
      : {}),
  };
};

export function resolveReminder(due: SpokenDueSpec, c: ReminderContext): ReminderResolution {
  switch (due.kind) {
    case 'none':
      return { kind: 'ready', date: null, time: null };
    case 'unclear':
      return { kind: 'ask', prompt: WHEN, options: [NO_DATE], due };
    case 'relative_minutes':
      return atMoment(c.nowMs + due.minutesFromNow * 60_000, due, c);
    case 'relative_to_event':
      return beforeEvent(due, c);
    case 'wall_clock':
      return onClock(due, c);
  }
}
