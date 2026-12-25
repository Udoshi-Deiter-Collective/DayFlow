/**
 * Dates and times as people say them, in English. What cannot be read for certain comes back as
 * `unclear`, so that it is asked instead of guessed.
 */

import type { SpokenDueSpec } from './wearableContract';

const ONES = [
  'zero',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'eleven',
  'twelve',
  'thirteen',
  'fourteen',
  'fifteen',
  'sixteen',
  'seventeen',
  'eighteen',
  'nineteen',
];
const TENS: Readonly<Record<string, number>> = {
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
};
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

const UNIT = 'one|two|three|four|five|six|seven|eight|nine';
const NUM = `(?:\\d{1,3}|(?:twenty|thirty|forty|fifty)[- ](?:${UNIT})|${ONES.slice(10).join('|')}|${Object.keys(TENS).join('|')}|${UNIT}|an?)`;
const DAY = DAYS.join('|');
const DAY_SHORT = 'sun|mon|tues?|wed|thurs?|thu|fri|sat';
const MONTH =
  '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const PART = 'morning|afternoon|evening|night';
/** "tomorrow's agenda" is about tomorrow, not due tomorrow. */
const END = "(?![\\w'])";

const re = (source: string): RegExp => new RegExp(source, 'i');
const pad2 = (n: number): string => String(n).padStart(2, '0');
const squeeze = (s: string): string => s.replace(/\s+/g, ' ').trim();
const cut = (text: string, m: RegExpExecArray): string =>
  squeeze(`${text.slice(0, m.index)} ${text.slice(m.index + m[0].length)}`);

export function parseSpokenNumber(raw: string): number | null {
  const s = raw.trim().toLowerCase();
  if (/^\d+$/.test(s)) return Number(s);
  if (s === 'a' || s === 'an') return 1;
  const small = ONES.indexOf(s);
  if (small >= 0) return small;
  const [tens = '', ones] = s.split(/[- ]/);
  const base = TENS[tens];
  if (base === undefined) return null;
  return ones === undefined ? base : base + Math.max(0, ONES.indexOf(ones));
}

export interface LocalParts {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
  readonly weekday: number;
}

/** What a clock in this time zone shows at this moment. */
export function localPartsInTimeZone(ms: number, timeZone: string): LocalParts {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(ms));
  const get = (type: string): number => Number(parts.find((p) => p.type === type)?.value ?? '0');
  const [year, month, day] = [get('year'), get('month'), get('day')];
  return {
    year,
    month,
    day,
    hour: get('hour'),
    minute: get('minute'),
    weekday: new Date(Date.UTC(year, month - 1, day)).getUTCDay(),
  };
}

export const formatWallClockDate = (year: number, month: number, day: number): string =>
  `${year}-${pad2(month)}-${pad2(day)}`;

export const wallClock = (
  ms: number,
  timeZone: string,
): { readonly date: string; readonly time: string } => {
  const p = localPartsInTimeZone(ms, timeZone);
  return {
    date: formatWallClockDate(p.year, p.month, p.day),
    time: `${pad2(p.hour)}:${pad2(p.minute)}`,
  };
};

/** Counts in calendar days, so days of 23 or 25 hours do not matter. */
export function addCalendarDays(year: number, month: number, day: number, delta: number): string {
  return new Date(Date.UTC(year, month - 1, day + delta)).toISOString().slice(0, 10);
}

/**
 * Every moment at which a clock in this zone shows this date and time: one as a rule, none when the
 * clocks skip it in spring, two when they repeat it in autumn. Earliest first.
 */
export function momentsAt(date: string, time: string, timeZone: string): readonly number[] {
  const asUtc = Date.parse(`${date}T${time}:00Z`);
  const offsets = [-86_400_000, 86_400_000].map((shift) => {
    const at = asUtc + shift;
    const shown = wallClock(at, timeZone);
    return Date.parse(`${shown.date}T${shown.time}:00Z`) - at;
  });
  return [...new Set(offsets)]
    .map((offset) => asUtc - offset)
    .filter((ms) => {
      const shown = wallClock(ms, timeZone);
      return shown.date === date && shown.time === time;
    })
    .sort((a, b) => a - b);
}

type Meridiem = 'am' | 'pm' | 'night';

export interface FoundTime {
  readonly match: RegExpExecArray;
  readonly hour: number;
  readonly minute: number;
  readonly meridiem: Meridiem | null;
}

const MERIDIEM =
  '(a\\.? ?m\\.?|p\\.? ?m\\.?|in the morning|in the afternoon|in the evening|at night)(?![a-z0-9])';
const HOUR = `(\\d{1,2}|${UNIT}|ten|eleven|twelve)`;
const SPOKEN_MINUTE = `(?:oh|o)[- ](?:${UNIT})|ten|fifteen|(?:twenty|thirty|forty|fifty)(?:[- ](?:${UNIT}))?`;
const NOON = re(`\\b(?:at |by )?(noon|midday|midnight)${END}`);
const PAST = re(
  `\\b(?:at |by )?(half|(?:a )?quarter|${NUM}(?: minutes?)?) (past|to) ${HOUR}(?: ${MERIDIEM})?${END}`,
);
const CLOCK = `(?<![\\w$.,:/-])(at |by )?${HOUR}(?::(\\d{2})| (${SPOKEN_MINUTE})| (\\d{2})(?= ?[ap]\\.? ?m))?( ?o'?clock)?(?: ?${MERIDIEM})?(?![\\w:%/])`;

const meridiemOf = (raw: string | undefined): Meridiem | null => {
  if (raw === undefined) return null;
  const s = raw.toLowerCase();
  if (s === 'at night') return 'night';
  return s.startsWith('a') || s === 'in the morning' ? 'am' : 'pm';
};

/** The first time of day in the text. A bare number counts only after "at" or "by". */
export function findTime(text: string): FoundTime | null {
  const noon = NOON.exec(text);
  if (noon !== null) {
    const night = noon[1]?.toLowerCase() === 'midnight';
    return { match: noon, hour: night ? 0 : 12, minute: 0, meridiem: night ? 'am' : 'pm' };
  }
  const past = PAST.exec(text);
  if (past !== null) {
    const word = (past[1] ?? '').toLowerCase();
    const minutes = word.startsWith('half')
      ? 30
      : word.endsWith('quarter')
        ? 15
        : (parseSpokenNumber(word.replace(/ minutes?$/, '')) ?? 0);
    const hour = parseSpokenNumber(past[3] ?? '') ?? 0;
    const before = past[2]?.toLowerCase() === 'to';
    if ((past[4] !== undefined || /^(?:at|by) /i.test(past[0])) && minutes < 60 && hour <= 23) {
      return {
        match: past,
        hour: before ? (hour === 1 ? 12 : hour - 1) : hour,
        minute: before ? 60 - minutes : minutes,
        meridiem: meridiemOf(past[4]),
      };
    }
  }
  const clock = new RegExp(CLOCK, 'gi');
  for (let m = clock.exec(text); m !== null; m = clock.exec(text)) {
    if (m[1] === undefined && m[3] === undefined && m[6] === undefined && m[7] === undefined) {
      continue;
    }
    const hour = parseSpokenNumber(m[2] ?? '') ?? 99;
    const words = (m[4] ?? '').replace(/^o[h]?[- ]/i, '');
    const minute = Number(m[3] ?? m[5] ?? (words === '' ? 0 : (parseSpokenNumber(words) ?? 99)));
    if (hour <= 23 && minute <= 59) {
      return { match: m, hour, minute, meridiem: meridiemOf(m[7]) };
    }
  }
  return null;
}

/** "9 in the evening" is 21; null when the words contradict or leave it open. */
const hourOf24 = (hour: number, meridiem: Meridiem): number | null => {
  if (hour > 12 || hour === 0) return hour;
  if (meridiem === 'night') return hour >= 5 && hour < 12 ? hour + 12 : null;
  return meridiem === 'am' ? hour % 12 : (hour % 12) + 12;
};

export interface FoundDate {
  readonly match: RegExpExecArray;
  /** Several when the words can mean more than one day; none when they name no day that exists. */
  readonly dates: readonly string[];
  readonly part: Meridiem | null;
}

const partOf = (raw: string | undefined): Meridiem | null =>
  raw === undefined
    ? null
    : raw.toLowerCase() === 'morning'
      ? 'am'
      : raw.toLowerCase() === 'night'
        ? 'night'
        : 'pm';

const weekdayDates = (now: LocalParts, target: number, prefix: string): readonly string[] => {
  const at = (delta: number): string => addCalendarDays(now.year, now.month, now.day, delta);
  const ahead = (target - now.weekday + 7) % 7;
  if (prefix.startsWith('next')) {
    if (ahead === 0) return [at(7)];
    // Weeks begin on Sunday for some and on Monday for others.
    const sameWeek = target > now.weekday || (target + 6) % 7 > (now.weekday + 6) % 7;
    return sameWeek ? [at(ahead), at(ahead + 7)] : [at(ahead)];
  }
  if (ahead === 0) return prefix.startsWith('this') ? [at(0)] : [at(0), at(7)];
  return [at(ahead)];
};

const monthDates = (
  now: LocalParts,
  monthRaw: string,
  day: number,
  year: string | undefined,
): readonly string[] => {
  const month = MONTHS.indexOf(monthRaw.slice(0, 3).toLowerCase()) + 1;
  const make = (y: number): string | null => {
    const date = formatWallClockDate(y, month, day);
    return addCalendarDays(y, month, day, 0) === date ? date : null;
  };
  if (year !== undefined) return [make(Number(year))].filter((d) => d !== null);
  const today = formatWallClockDate(now.year, now.month, now.day);
  const [thisYear, nextYear] = [make(now.year), make(now.year + 1)];
  if (thisYear !== null && thisYear >= today) return [thisYear];
  if (nextYear === null) return [];
  // Last week's date was more likely a slip than a date in a year.
  const recent = addCalendarDays(now.year, now.month, now.day, -60);
  return thisYear !== null && thisYear >= recent ? [] : [nextYear];
};

/** The first day in the text, or null when none is named in a form that is known here. */
export function findDate(text: string, now: LocalParts): FoundDate | null {
  const at = (delta: number): string => addCalendarDays(now.year, now.month, now.day, delta);
  const iso = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(text);
  if (iso !== null) {
    const real = addCalendarDays(Number(iso[1]), Number(iso[2]), Number(iso[3]), 0) === iso[0];
    return { match: iso, dates: real ? [iso[0]] : [], part: null };
  }
  const after = re(`\\b(?:on )?(?:the )?day after tomorrow${END}`).exec(text);
  if (after !== null) return { match: after, dates: [at(2)], part: null };
  const tomorrow = re(`\\b(?:by )?tomorrow(?: (${PART}))?${END}`).exec(text);
  if (tomorrow !== null) return { match: tomorrow, dates: [at(1)], part: partOf(tomorrow[1]) };
  const today = re(`\\b(?:today|tonight|this (morning|afternoon|evening))${END}`).exec(text);
  if (today !== null) {
    const part = today[0].toLowerCase() === 'tonight' ? 'night' : partOf(today[1]);
    return { match: today, dates: [at(0)], part };
  }
  const count = re(
    `\\b(?:in (${NUM}) (days?|weeks?)|(${NUM}) (days?|weeks?) from (?:now|today))${END}`,
  ).exec(text);
  if (count !== null) {
    const n = parseSpokenNumber(count[1] ?? count[3] ?? '') ?? 0;
    const week = (count[2] ?? count[4] ?? '').toLowerCase().startsWith('week');
    return { match: count, dates: [at(week ? n * 7 : n)], part: null };
  }
  const month =
    re(
      `\\b(?:on |by )?(${MONTH})\\.? (?:the )?(\\d{1,2})(?:st|nd|rd|th)?(?:,? (\\d{4}))?${END}`,
    ).exec(text) ?? null;
  if (month !== null) {
    return {
      match: month,
      dates: monthDates(now, month[1] ?? '', Number(month[2]), month[3]),
      part: null,
    };
  }
  const dayFirst = re(
    `\\b(?:on |by )?(?:the )?(\\d{1,2})(?:st|nd|rd|th)?(?: of)? (${MONTH})(?:,? (\\d{4}))?${END}`,
  ).exec(text);
  if (dayFirst !== null) {
    return {
      match: dayFirst,
      dates: monthDates(now, dayFirst[2] ?? '', Number(dayFirst[1]), dayFirst[3]),
      part: null,
    };
  }
  const weekday =
    re(
      `(?<!\\b(?:last|every|each) )\\b(?:(next|this(?: coming)?|on|by) )?(${DAY})(?: (${PART}))?${END}`,
    ).exec(text) ?? re(`\\b(next|this|on) (${DAY_SHORT})()${END}`).exec(text);
  if (weekday !== null) {
    const name = (weekday[2] ?? '').slice(0, 3).toLowerCase();
    const target = DAYS.findIndex((d) => d.startsWith(name));
    return {
      match: weekday,
      dates: weekdayDates(now, target, (weekday[1] ?? '').toLowerCase()),
      part: partOf(weekday[3] || undefined),
    };
  }
  return null;
}

/** Words about time that nothing above can read. */
const UNREAD: readonly RegExp[] = [
  `\\b(?:every|each) (?:other )?(?:day|week|month|year|morning|afternoon|evening|night|weekday|weekend|${DAY})s?${END}`,
  `\\b(?:next|this|coming) (?:week|weekend|month|quarter|year)${END}`,
  `\\b(?:on|at|over) the weekend${END}`,
  `\\bend of (?:the |this |next )?(?:day|week|month|quarter|year)${END}`,
  `\\b(?:in|by|before|until|after|on) ${MONTH}${END}`,
  `\\b(?:on|by) the \\d{1,2}(?:st|nd|rd|th)${END}`,
  '\\b(?:on|by) \\d{1,2}/\\d{1,2}(?:/\\d{2,4})?\\b',
  '^\\d{1,2}/\\d{1,2}(?:/\\d{2,4})?\\b',
  `\\b(?:before|after) (?:breakfast|lunch|dinner|work|school)${END}`,
  `\\b(?:on|by|before) (?:christmas|new year|easter|thanksgiving)`,
  `^(?:later|soon)${END}|\\blater (?:today|this|tonight)${END}`,
  `\\b(?:today|tonight|tomorrow)${END}`,
  `\\b(?:in|after) (?:[\\w-]+ ){1,5}(?:seconds?|minutes?|hours?|days?|weeks?|months?|years?)${END}`,
  `\\b(?:days?|weeks?|months?|hours?|minutes?) (?:before|after|from now)${END}`,
  `\\b(?:in|at) the (?:morning|afternoon|evening)${END}|\\bat night${END}|\\bthis (?:${PART})${END}`,
].map(re);

const BEFORE = re(
  `\\b(half an hour|${NUM} (?:minutes?|mins?|hours?|hrs?)) before(?: (?:it|that|then|(?:the|my|our) (?:next )?(?:meeting|event)))?(?=$| to |[,.])`,
);
const BEFORE_NAMED = re(
  `\\b(half an hour|${NUM} (?:minutes?|mins?|hours?|hrs?)) before (?:the |my |our )?(?:next )?(.+?)(?=$| to |[,.])`,
);
const FROM_NOW = re(
  `\\b(?:in |after )?(half an hour|${NUM} (?:minutes?|mins?|hours?|hrs?))(?: and (a half|a quarter|${NUM} (?:minutes?|mins?)))?( from now)?${END}`,
);

const minutesOf = (raw: string): number => {
  if (/^half an hour$/i.test(raw)) return 30;
  if (/^a half$/i.test(raw)) return 30;
  if (/^a quarter$/i.test(raw)) return 15;
  const [, amount = '', unit = ''] = /^(.+) (\w+)$/.exec(raw) ?? [];
  return (parseSpokenNumber(amount) ?? 0) * (/^h/i.test(unit) ? 60 : 1);
};

export interface ParsedDue {
  readonly due: SpokenDueSpec;
  /** The text without the words that said when. */
  readonly rest: string;
}

const readDue = (text: string, now: LocalParts): ParsedDue => {
  const generic = BEFORE.exec(text);
  if (generic !== null) {
    const minutesBefore = minutesOf(generic[1] ?? '');
    return { due: { kind: 'relative_to_event', minutesBefore }, rest: cut(text, generic) };
  }
  const named = BEFORE_NAMED.exec(text);
  if (named !== null) {
    const eventHint = squeeze(named[2] ?? '');
    if (findTime(`at ${eventHint}`) !== null || findDate(eventHint, now) !== null) {
      return { due: { kind: 'unclear', phrase: named[0] }, rest: text };
    }
    return {
      due: { kind: 'relative_to_event', minutesBefore: minutesOf(named[1] ?? ''), eventHint },
      rest: cut(text, named),
    };
  }
  const relative = FROM_NOW.exec(text);
  if (relative !== null && (/^(?:in|after) /i.test(relative[0]) || relative[3] !== undefined)) {
    const minutesFromNow =
      minutesOf(relative[1] ?? '') + (relative[2] === undefined ? 0 : minutesOf(relative[2]));
    return { due: { kind: 'relative_minutes', minutesFromNow }, rest: cut(text, relative) };
  }

  const day = findDate(text, now);
  const withoutDay = day === null ? text : cut(text, day.match);
  const time = findTime(withoutDay);
  const rest = time === null ? withoutDay : cut(withoutDay, time.match);
  if (day === null && time === null) return { due: { kind: 'none' }, rest: text };
  const unclear: ParsedDue = {
    due: { kind: 'unclear', phrase: (day?.match ?? time?.match)?.[0].trim() ?? '' },
    rest,
  };
  if (day !== null && day.dates.length === 0) return unclear;
  // "Tomorrow morning" names no time. Dropping the "morning" would hide that.
  if (day !== null && day.part !== null && time === null) return unclear;
  const date = day?.dates[0] ?? formatWallClockDate(now.year, now.month, now.day);
  const base = {
    kind: 'wall_clock' as const,
    date,
    dateSaid: day !== null,
    ...(day !== null && day.dates.length > 1 ? { dateChoices: day.dates } : {}),
  };
  if (time === null) return { due: { ...base, time: null }, rest };
  const meridiem = time.meridiem ?? day?.part ?? null;
  const twentyFour = time.hour === 0 || time.hour > 12 || /^(?:at |by )?0\d/i.test(time.match[0]);
  if (meridiem === null && !twentyFour) {
    return {
      due: {
        ...base,
        time: `${pad2(time.hour)}:${pad2(time.minute)}`,
        ambiguousHour: time.hour,
      },
      rest,
    };
  }
  const hour = meridiem === null || twentyFour ? time.hour : hourOf24(time.hour, meridiem);
  if (hour === null) return unclear;
  return { due: { ...base, time: `${pad2(hour)}:${pad2(time.minute)}` }, rest };
};

/** Reads when something is due, and leaves out of `rest` only the words that said so. */
export function parseSpokenDue(text: string, nowMs: number, timeZone: string): ParsedDue {
  const now = localPartsInTimeZone(nowMs, timeZone);
  const clean = squeeze(text);
  const read = readDue(clean, now);
  if (read.due.kind === 'unclear') return read;
  const second =
    read.due.kind !== 'none' && (findDate(read.rest, now) !== null || findTime(read.rest) !== null);
  const unread = UNREAD.map((r) => r.exec(read.rest)).find((m) => m !== null) ?? null;
  if (!second && unread === null) return read;
  // Only words at the very start surely belong to the time and not to the task.
  const rest = unread?.index === 0 ? cut(read.rest, unread) : clean;
  return { due: { kind: 'unclear', phrase: unread?.[0].trim() ?? clean }, rest };
}

/** An answer to a question about the time: what it leaves out stays as it was said before. */
export function mergeDue(before: SpokenDueSpec, answer: SpokenDueSpec): SpokenDueSpec {
  if (answer.kind !== 'wall_clock' || before.kind !== 'wall_clock') return answer;
  if (answer.dateSaid && answer.time === null && before.time !== null) {
    const { dateChoices: _choices, ...kept } = before;
    return {
      ...kept,
      date: answer.date,
      dateSaid: true,
      ...(answer.dateChoices ? { dateChoices: answer.dateChoices } : {}),
    };
  }
  if (!answer.dateSaid && before.dateSaid) {
    return {
      ...answer,
      date: before.date,
      dateSaid: true,
      ...(before.dateChoices ? { dateChoices: before.dateChoices } : {}),
    };
  }
  return answer;
}
