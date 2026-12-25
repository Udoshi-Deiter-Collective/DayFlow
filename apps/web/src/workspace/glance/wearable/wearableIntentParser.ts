/**
 * Local-first deterministic allowlisted intent parser for Glance Voice & Meta Glasses.
 * Runs 100% locally with zero network or model calls. Handles accents/fillers, self-corrections,
 * spoken numbers, relative reminders, DST-safe wall-clock dates, and "next Friday" resolution.
 */

import type {
  SpokenDueSpec,
  WearableClarificationContext,
  WearableClarificationOption,
  WearableParsedIntent,
} from './wearableContract';

const NUMBER_WORDS: Readonly<Record<string, number>> = {
  zero: 0,
  one: 1,
  a: 1,
  an: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
  twentyfive: 25,
  'twenty-five': 25,
  'twenty five': 25,
  thirty: 30,
  forty: 40,
  fortyfive: 45,
  'forty-five': 45,
  'forty five': 45,
  fifty: 50,
  sixty: 60,
};

const WEEKDAYS: Readonly<Record<string, number>> = {
  sunday: 0,
  sun: 0,
  monday: 1,
  mon: 1,
  tuesday: 2,
  tue: 2,
  tues: 2,
  wednesday: 3,
  wed: 3,
  thursday: 4,
  thu: 4,
  thurs: 4,
  friday: 5,
  fri: 5,
  saturday: 6,
  sat: 6,
};

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/**
 * Extracts local wall-clock calendar components in a target IANA timeZone without assuming the host
 * process runs in that timeZone. Safe across DST spring-forward/fall-back transitions.
 */
export function localPartsInTimeZone(
  ms: number,
  timeZone: string,
): {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
  readonly weekday: number;
} {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      weekday: 'short',
      hourCycle: 'h23',
    }).formatToParts(new Date(ms));
  } catch {
    const d = new Date(ms);
    return {
      year: d.getFullYear(),
      month: d.getMonth() + 1,
      day: d.getDate(),
      hour: d.getHours(),
      minute: d.getMinutes(),
      weekday: d.getDay(),
    };
  }
  const get = (type: string): string => parts.find((p) => p.type === type)?.value ?? '0';
  const wkStr = get('weekday').toLowerCase().slice(0, 3);
  const weekday = WEEKDAYS[wkStr] ?? 0;
  const rawHour = Number(get('hour'));
  return {
    year: Number(get('year')),
    month: Number(get('month')),
    day: Number(get('day')),
    hour: rawHour === 24 ? 0 : rawHour,
    minute: Number(get('minute')),
    weekday,
  };
}

/**
 * Adds calendar days to a YYYY-MM-DD wall-clock date using UTC calendar math (immune to DST 23h/25h days).
 */
export function addCalendarDays(
  year: number,
  month: number,
  day: number,
  deltaDays: number,
): string {
  const utc = new Date(Date.UTC(year, month - 1, day + deltaDays));
  return `${utc.getUTCFullYear()}-${pad2(utc.getUTCMonth() + 1)}-${pad2(utc.getUTCDate())}`;
}

export function formatWallClockDate(year: number, month: number, day: number): string {
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

export function parseSpokenNumber(raw: string): number | null {
  const cleaned = raw.trim().toLowerCase().replace(/\s+/g, ' ');
  if (/^\d+$/.test(cleaned)) return Number(cleaned);
  if (cleaned in NUMBER_WORDS) return NUMBER_WORDS[cleaned] ?? null;
  return null;
}

/**
 * Cleans ASR noise, leading wake/filler words, and inline self-corrections.
 * Example: "uh hey glance remind me at 8, no make that 9 am to call Sam"
 */
export function normalizeUtterance(raw: string): string {
  let s = raw
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\s+/g, ' ')
    .trim();

  // Strip common speech fillers / wake preambles (note: no ambient wake word; handles users saying "hey glance" inside an active session)
  s = s.replace(/^(?:(?:um|uh|er|okay|ok|hey|hi|please|glance|hey glance)[,\s]+)+/i, '').trim();

  // Handle inline self-corrections like "X, actually Y" or "X, no make that Y" or "X wait Y"
  const correctionRe =
    /\b(?:no[,\s]+make\s+that|no[,\s]+actually|actually[,\s]+make\s+that|wait[,\s]+make\s+that|sorry[,\s]+make\s+that)\s+(.+)$/i;
  const corrMatch = correctionRe.exec(s);
  if (corrMatch?.[1]) {
    const prefix = s.slice(0, corrMatch.index).trim();
    const replacement = corrMatch[1].trim();
    // If prefix starts with "remind me ...", preserve the command verb while replacing the trailing clause
    if (/^remind\s+me\b/i.test(prefix) && !/^remind\s+me\b/i.test(replacement)) {
      s = `remind me ${replacement}`;
    } else if (
      /^(?:add|create)\s+(?:a\s+)?task\b/i.test(prefix) &&
      !/^(?:add|create)\b/i.test(replacement)
    ) {
      s = `add task ${replacement}`;
    } else {
      s = replacement;
    }
  }

  // Handle trailing filler "please" / "thanks"
  s = s.replace(/[,\s]+(?:please|thanks|thank you)[.?!]*$/i, '').trim();
  return s;
}

function parseClockTime(
  hourRaw: string,
  minuteRaw: string | undefined,
  ampmRaw: string | undefined,
): { readonly time: string; readonly ambiguousHour?: number } | null {
  const num = parseSpokenNumber(hourRaw);
  if (num === null || num < 0 || num > 23) return null;
  const minute = minuteRaw ? Number(minuteRaw) : 0;
  if (!Number.isFinite(minute) || minute < 0 || minute > 59) return null;

  if (ampmRaw) {
    const lower = ampmRaw.toLowerCase().replace(/\./g, '').trim();
    let h = num;
    if (
      lower === 'pm' ||
      lower === 'p m' ||
      lower === 'in the evening' ||
      lower === 'at night' ||
      lower === 'in the afternoon'
    ) {
      if (h < 12) h += 12;
    } else if (lower === 'am' || lower === 'a m' || lower === 'in the morning') {
      if (h === 12) h = 0;
    }
    return { time: `${pad2(h)}:${pad2(minute)}` };
  }

  // 24-hour explicit format (e.g. 14:30 or 09:00 or 0:00) is unambiguous
  if (num >= 13 || num === 0 || (hourRaw.length === 2 && hourRaw.startsWith('0'))) {
    return { time: `${pad2(num)}:${pad2(minute)}` };
  }
  if (num === 12) {
    return { time: `12:${pad2(minute)}` };
  }
  // Bare 1..11 without AM/PM is ambiguous (e.g., "tomorrow at nine")
  return { time: `${pad2(num)}:${pad2(minute)}`, ambiguousHour: num };
}

function resolveWeekdayDate(
  nowParts: ReturnType<typeof localPartsInTimeZone>,
  targetWeekday: number,
  isNextPrefix: boolean,
): string {
  let delta = (targetWeekday - nowParts.weekday + 7) % 7;
  if (delta === 0) delta = 7;
  // "next Friday" when today is earlier in the same week: if delta <= 6 and "next" explicitly used on same day it's +7;
  // for common English usage "next Friday" means the upcoming Friday if >= 2 days away, or following week if tomorrow/today.
  // Keep predictable and DST-safe: upcoming occurrence of weekday (1..7 days out), or +7 if delta === 0.
  if (isNextPrefix && delta === 0) {
    delta = 7;
  }
  return addCalendarDays(nowParts.year, nowParts.month, nowParts.day, delta);
}

/**
 * Parses a spoken task/reminder request into title, due spec, and priority.
 */
function parseCreateTask(text: string, nowMs: number, timeZone: string): WearableParsedIntent {
  const nowParts = localPartsInTimeZone(nowMs, timeZone);
  const todayDate = formatWallClockDate(nowParts.year, nowParts.month, nowParts.day);
  const tomorrowDate = addCalendarDays(nowParts.year, nowParts.month, nowParts.day, 1);

  let working = text
    .replace(
      /^(?:remind\s+me|set\s+a\s+reminder|add\s+(?:a\s+)?task|create\s+(?:a\s+)?task|remember\s+to|capture\s+task|todo)\s*/i,
      '',
    )
    .replace(/[.?!]+$/, '')
    .trim();

  let priority: 'low' | 'normal' | 'high' = 'normal';
  if (/\b(?:high\s+priority|urgent|asap|critical)\b/i.test(working)) {
    priority = 'high';
    working = working.replace(/\b(?:high\s+priority|urgent|asap|critical)\b/gi, '').trim();
  } else if (/\blow\s+priority\b/i.test(working)) {
    priority = 'low';
    working = working.replace(/\blow\s+priority\b/gi, '').trim();
  }

  let due: SpokenDueSpec = { kind: 'none' };

  // 1. Relative to next meeting: "five minutes before to bring the prototype" / "10 min before the meeting to ..."
  const relBeforeRe =
    /\b(half\s+an\s+hour|an\s+hour|\d+|one|two|three|four|five|ten|fifteen|twenty|twenty[- ]five|thirty|forty[- ]five|sixty)\s*(?:minutes?|mins?|hours?|hrs?)?\s+before(?:\s+(?:it|the\s+(?:meeting|call|event)|my\s+next\s+(?:meeting|call|event)))?\b/i;
  const relBefore = relBeforeRe.exec(working);
  if (relBefore?.[1]) {
    const rawNum = relBefore[1].toLowerCase();
    let minutesBefore = 5;
    if (rawNum === 'half an hour') minutesBefore = 30;
    else if (rawNum === 'an hour') minutesBefore = 60;
    else {
      const n = parseSpokenNumber(rawNum) ?? 5;
      minutesBefore = /hours?|hrs?/i.test(relBefore[0]) ? n * 60 : n;
    }
    due = { kind: 'relative_to_next_event', minutesBefore };
    working =
      `${working.slice(0, relBefore.index)} ${working.slice(relBefore.index + relBefore[0].length)}`.trim();
  }

  // 2. Relative from now: "in 15 minutes to ..." / "in half an hour to ..."
  if (due.kind === 'none') {
    const inRelRe =
      /\bin\s+(half\s+an\s+hour|an\s+hour|\d+|one|two|three|four|five|ten|fifteen|twenty|thirty|forty[- ]five|sixty)\s*(minutes?|mins?|hours?|hrs?)?\b/i;
    const inRel = inRelRe.exec(working);
    if (inRel?.[1] && (inRel[2] || /hour/i.test(inRel[1]))) {
      const rawNum = inRel[1].toLowerCase();
      let mins = 15;
      if (rawNum === 'half an hour') mins = 30;
      else if (rawNum === 'an hour') mins = 60;
      else {
        const n = parseSpokenNumber(rawNum) ?? 15;
        mins = inRel[2] && /hours?|hrs?/i.test(inRel[2]) ? n * 60 : n;
      }
      due = { kind: 'relative_minutes', minutesFromNow: mins };
      working =
        `${working.slice(0, inRel.index)} ${working.slice(inRel.index + inRel[0].length)}`.trim();
    }
  }

  // 3. Explicit date + optional time: "tomorrow at nine", "next Friday at 2pm", "today at 4:30 pm", "at 3pm"
  if (due.kind === 'none') {
    let targetDate: string | null = null;
    let dateLabel = '';

    const isoMatch = /\b(\d{4}-\d{2}-\d{2})\b/.exec(working);
    if (isoMatch?.[1]) {
      targetDate = isoMatch[1];
      dateLabel = isoMatch[1];
      working = working.replace(isoMatch[0], ' ').trim();
    } else if (/\btomorrow\b/i.test(working)) {
      targetDate = tomorrowDate;
      dateLabel = 'tomorrow';
      working = working.replace(/\btomorrow\b/i, ' ').trim();
    } else if (/\btoday\b|\btonight\b/i.test(working)) {
      targetDate = todayDate;
      dateLabel = /\btonight\b/i.test(working) ? 'tonight' : 'today';
      working = working.replace(/\btoday\b|\btonight\b/i, ' ').trim();
    } else {
      const wkRe =
        /\b(next\s+|this\s+)?(sunday|monday|tuesday|wednesday|thursday|friday|saturday|sun|mon|tues?|wed|thurs?|fri|sat)\b/i;
      const wkMatch = wkRe.exec(working);
      if (wkMatch?.[2]) {
        const wkNum = WEEKDAYS[wkMatch[2].toLowerCase()];
        if (wkNum !== undefined) {
          targetDate = resolveWeekdayDate(
            nowParts,
            wkNum,
            Boolean(wkMatch[1]?.toLowerCase().includes('next')),
          );
          dateLabel = wkMatch[0].trim();
          working =
            `${working.slice(0, wkMatch.index)} ${working.slice(wkMatch.index + wkMatch[0].length)}`.trim();
        }
      }
    }

    // Time extraction: "at 9", "at nine", "at 9:30 am", "at noon", "at midnight", "at 14:00", "at 9 in the morning"
    let parsedTime: { readonly time: string; readonly ambiguousHour?: number } | null = null;
    const noonRe = /\b(?:at\s+)?(noon|midnight)\b/i;
    const noonMatch = noonRe.exec(working);
    if (noonMatch?.[1]) {
      parsedTime = { time: noonMatch[1].toLowerCase() === 'noon' ? '12:00' : '00:00' };
      working =
        `${working.slice(0, noonMatch.index)} ${working.slice(noonMatch.index + noonMatch[0].length)}`.trim();
    } else {
      const timeRe =
        /\b(?:at\s+)?(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)(?::(\d{2}))?(?:\s*(a\.?m\.?|p\.?m\.?|in the morning|in the afternoon|in the evening|at night|o'?clock))?\b/i;
      const timeMatch = timeRe.exec(working);
      if (timeMatch?.[1]) {
        const hasAt = /\bat\s+/i.test(timeMatch[0]);
        const hasColon = Boolean(timeMatch[2]);
        const hasMeridiem = Boolean(timeMatch[3]);
        if (hasAt || hasColon || hasMeridiem) {
          const meridiem =
            timeMatch[3] && !/o'?clock/i.test(timeMatch[3]) ? timeMatch[3] : undefined;
          parsedTime = parseClockTime(timeMatch[1], timeMatch[2], meridiem);
          if (parsedTime) {
            working =
              `${working.slice(0, timeMatch.index)} ${working.slice(timeMatch.index + timeMatch[0].length)}`.trim();
          }
        }
      }
    }

    if (targetDate || parsedTime) {
      const resolvedDate = targetDate ?? todayDate;
      const label = [dateLabel || resolvedDate, parsedTime?.time ?? ''].filter(Boolean).join(' ');
      due = {
        kind: 'wall_clock',
        date: resolvedDate,
        time: parsedTime?.time ?? null,
        ...(parsedTime?.ambiguousHour !== undefined
          ? { ambiguousHour: parsedTime.ambiguousHour }
          : {}),
        label,
      };
    }
  }

  // Clean leading connector "to ..." / "that ..." / "about ..."
  const cleanTitle = working
    .replace(/^(?:to|that|about|for|on|at)\s+/i, '')
    .replace(/\s+/g, ' ')
    .replace(/^[,.\s-]+|[,.\s-]+$/g, '')
    .trim();

  return {
    intent: 'createTask',
    title: cleanTitle || 'Follow up',
    due,
    priority,
  };
}

/**
 * Resolves a spoken "since ..." phrase into a reference timestamp for "What changed?".
 */
export function resolveSinceHintMs(
  hint: string | undefined,
  nowMs: number,
  timeZone: string,
): number | undefined {
  if (!hint) return undefined;
  const h = hint.trim().toLowerCase();
  const parts = localPartsInTimeZone(nowMs, timeZone);

  const shiftToLocalHour = (targetHour: number): number => {
    const deltaMinutes = (parts.hour - targetHour) * 60 + parts.minute;
    return deltaMinutes >= 0
      ? nowMs - deltaMinutes * 60_000
      : nowMs - (deltaMinutes + 1440) * 60_000;
  };

  if (/\blunch\b|\bnoon\b|\bmidday\b/.test(h)) return shiftToLocalHour(12);
  if (/\bthis morning\b|\bmorning\b|\bbreakfast\b/.test(h)) return shiftToLocalHour(8);
  if (/\byesterday\b/.test(h)) return nowMs - 24 * 3_600_000;

  const agoRe =
    /(\d+|one|two|three|four|five|six|ten|fifteen|thirty)\s*(minutes?|mins?|hours?|hrs?)/i;
  const ago = agoRe.exec(h);
  if (ago?.[1] && ago[2]) {
    const n = parseSpokenNumber(ago[1]) ?? 1;
    return nowMs - (/hour|hr/i.test(ago[2]) ? n * 3_600_000 : n * 60_000);
  }

  const clockRe = /(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i;
  const clock = clockRe.exec(h);
  if (clock?.[1]) {
    const parsed = parseClockTime(clock[1], clock[2], clock[3]);
    if (parsed) {
      const [hh] = parsed.time.split(':').map(Number);
      if (hh !== undefined) return shiftToLocalHour(hh);
    }
  }
  return undefined;
}

/**
 * Matches a user utterance against an active, non-expired clarification context.
 * Enforces §3: generic "yes" NEVER approves a stale, expired, or ambiguous choice.
 */
export function matchClarificationReply(
  rawText: string,
  clarification: WearableClarificationContext,
  nowMs: number,
):
  | { readonly matched: 'cancel' }
  | { readonly matched: 'expired' }
  | { readonly matched: 'option'; readonly option: WearableClarificationOption }
  | { readonly matched: 'note_body'; readonly body: string }
  | { readonly matched: 'none' } {
  const norm = normalizeUtterance(rawText).toLowerCase();
  if (/^(?:cancel|never\s*mind|forget\s+it|stop|abort|no\s+thanks|discard)\b/.test(norm)) {
    return { matched: 'cancel' };
  }
  if (nowMs >= clarification.expiresAtMs) {
    return { matched: 'expired' };
  }
  // Never accept a bare generic "yes" / "sure" / "ok" for disambiguation or proposals!
  if (/^(?:yes|yeah|yep|yup|sure|ok|okay|do it|confirm|go ahead)[.!?]*$/.test(norm)) {
    return { matched: 'none' };
  }

  if (clarification.kind === 'note_body') {
    const body = normalizeUtterance(rawText);
    return body.length > 0 ? { matched: 'note_body', body } : { matched: 'none' };
  }

  if (clarification.kind === 'ambiguous_time') {
    const wantAm = /\b(?:a\.?m\.?|morning)\b/i.test(norm);
    const wantPm = /\b(?:p\.?m\.?|afternoon|evening|night)\b/i.test(norm);
    if (wantAm && !wantPm) {
      const opt = clarification.options.find((o) => o.id === 'am');
      if (opt) return { matched: 'option', option: opt };
    }
    if (wantPm && !wantAm) {
      const opt = clarification.options.find((o) => o.id === 'pm');
      if (opt) return { matched: 'option', option: opt };
    }
  }

  // Ordinal references ("first", "second", "1", "2")
  if (/\b(?:first|one|1st|option\s*1|#?1)\b/.test(norm) && clarification.options[0]) {
    return { matched: 'option', option: clarification.options[0] };
  }
  if (/\b(?:second|two|2nd|option\s*2|#?2)\b/.test(norm) && clarification.options[1]) {
    return { matched: 'option', option: clarification.options[1] };
  }

  // Fuzzy label or time substring match (e.g. "the 2:15 call" or "review" or "studio")
  let best: { option: WearableClarificationOption; score: number } | null = null;
  const words = norm.split(/[^a-z0-9:]+/).filter((w) => w.length >= 2);
  for (const opt of clarification.options) {
    const hay = `${opt.label} ${opt.spokenLabel}`.toLowerCase();
    let score = 0;
    for (const w of words) {
      if (hay.includes(w)) score += w.includes(':') ? 3 : 1;
    }
    if (score > 0 && (!best || score > best.score)) {
      best = { option: opt, score };
    }
  }
  if (best) return { matched: 'option', option: best.option };
  return { matched: 'none' };
}

export function parseWearableIntent(
  rawText: string,
  opts: { readonly nowMs: number; readonly timeZone: string; readonly hasAttachment?: boolean },
): WearableParsedIntent {
  const cleaned = normalizeUtterance(rawText);
  const q = cleaned.toLowerCase();
  if (!q) return { intent: 'unknown', rawText };

  // ── 1. Precedence controls (§3: Stop, Repeat, More, Open on phone always win) ──
  if (/^(?:stop|quiet|be\s+quiet|shut\s+up|silence|hush|pause\s+speaking)[.!?]*$/.test(q)) {
    return { intent: 'stop' };
  }
  if (/^(?:cancel|never\s*mind|forget\s+it|discard|abort)[.!?]*$/.test(q)) {
    return { intent: 'cancel' };
  }
  if (
    /^(?:undo|undo\s+that|revert\s+that|take\s+that\s+back|remove\s+that\s+task)[.!?]*$/.test(q)
  ) {
    return { intent: 'undo' };
  }
  if (/^(?:repeat|say\s+(?:that\s+)?again|pardon|come\s+again|what\s+was\s+that)[.!?]*$/.test(q)) {
    return { intent: 'repeat' };
  }
  if (/^(?:more|tell\s+me\s+more|details|give\s+me\s+more|expand|more\s+details?)[.!?]*$/.test(q)) {
    return { intent: 'more' };
  }
  if (
    /^(?:open\s+(?:it\s+|that\s+|this\s+)?on\s+(?:my\s+)?phone|open\s+on\s+phone|show\s+(?:it\s+|that\s+)?on\s+(?:my\s+)?phone|open\s+in\s+dayflow|open\s+item)[.!?]*$/.test(
      q,
    )
  ) {
    return { intent: 'openItem' };
  }

  // ── 2. P3 Display card & Meeting-change watcher ──
  if (
    /\b(?:only\s+tell\s+me\s+if|watch\s+my\s+next\s+meeting|alert\s+me\s+if|let\s+me\s+know\s+if)\b.*\b(?:meeting|event|call|schedule)\b.*\b(?:change|changes|moves?|cancels?|updates?)\b/.test(
      q,
    ) ||
    /\bwatch\s+(?:my\s+)?next\s+(?:meeting|event)\b/.test(q)
  ) {
    return { intent: 'watchNextMeeting' };
  }
  if (
    /\b(?:show\s+(?:the\s+)?next\s+(?:two|2|one|1)\s+(?:things?|items?|events?)|display\s+card|glance\s+card|lens\s+card)\b/.test(
      q,
    )
  ) {
    const count = /\b(?:one|1)\b/.test(q) ? 1 : 2;
    return { intent: 'displayCard', count };
  }

  // ── 3. P2 Visual capture, step reading, running-late draft ──
  if (/\b(?:read\s+(?:the\s+)?next\s+step|next\s+step)\b/.test(q)) {
    return { intent: 'readNextStep', direction: 'next' };
  }
  if (
    /\b(?:previous\s+step|go\s+back\s+a\s+step|step\s+back|back\s+one\s+step|read\s+(?:the\s+)?previous\s+step)\b/.test(
      q,
    )
  ) {
    return { intent: 'readNextStep', direction: 'back' };
  }
  if (/\b(?:repeat\s+(?:that\s+|the\s+)?step|read\s+that\s+step\s+again)\b/.test(q)) {
    return { intent: 'readNextStep', direction: 'repeat' };
  }
  if (
    /\b(?:tell\s+them|let\s+them\s+know|message\s+them|text\s+them|email\s+them)\b.*\b(?:running\s+late|be\s+late|delayed|few\s+minutes\s+late)\b/.test(
      q,
    ) ||
    /\b(?:running\s+late\s+(?:draft|message|for\s+my\s+meeting)|i'?m\s+running\s+late)\b/.test(q)
  ) {
    const minsMatch = /(\d+|five|ten|fifteen|twenty)\s*(?:minutes?|mins?)/i.exec(q);
    const delayMinutes = minsMatch?.[1]
      ? (parseSpokenNumber(minsMatch[1]) ?? undefined)
      : undefined;
    return {
      intent: 'runningLateDraft',
      ...(delayMinutes !== undefined ? { delayMinutes } : {}),
    };
  }
  if (
    /\b(?:pull\s+out|extract|find|list)\b.*\b(?:action\s+items?|my\s+tasks?|whiteboard)\b/.test(q)
  ) {
    return { intent: 'photoActionItems' };
  }
  if (
    /\b(?:save\s+this\s+event|add\s+this\s+flyer|extract\s+(?:this\s+)?event|calendar\s+draft\s+from\s+(?:this\s+)?(?:photo|flyer|image))\b/.test(
      q,
    ) ||
    (opts.hasAttachment &&
      /\b(?:save\s+(?:this|event|flyer)|what\s+event|schedule\s+this)\b/.test(q))
  ) {
    return { intent: 'photoEventDraft' };
  }

  // ── 4. P1 Spotify Connect ──
  if (
    /\b(?:what'?s\s+playing|what\s+is\s+playing|current\s+song|current\s+track|spotify\s+status|which\s+song)\b/.test(
      q,
    )
  ) {
    return { intent: 'spotifyStatus' };
  }
  if (
    /\bspotify\b|\b(?:pause|resume|skip|next\s+track|previous\s+track)\s+(?:music|playback|spotify|song|track)\b/.test(
      q,
    ) ||
    /^(?:pause|resume|skip)\s+spotify\b/.test(q)
  ) {
    const deviceMatch = /\bon\s+(.+)$/i.exec(cleaned);
    const deviceHint = deviceMatch?.[1]?.replace(/[.!?]+$/, '').trim();
    if (/\bpause\b|\bstop\s+spotify\b/.test(q)) {
      return { intent: 'spotifyControl', command: 'pause', ...(deviceHint ? { deviceHint } : {}) };
    }
    if (/\b(?:next|skip)\b/.test(q)) {
      return { intent: 'spotifyControl', command: 'next', ...(deviceHint ? { deviceHint } : {}) };
    }
    if (/\b(?:previous|prev|back)\b/.test(q)) {
      return {
        intent: 'spotifyControl',
        command: 'previous',
        ...(deviceHint ? { deviceHint } : {}),
      };
    }
    return { intent: 'spotifyControl', command: 'play', ...(deviceHint ? { deviceHint } : {}) };
  }

  // ── 5. P1 Focus timer ──
  if (
    /\b(?:give\s+me|start|set)\b.*\bfocus\b/.test(q) ||
    /\bfocus\s+(?:for\s+)?(\d+|five|ten|fifteen|twenty|twenty[- ]five|thirty|forty[- ]five|sixty)\s*(?:minutes?|mins?)\b/.test(
      q,
    )
  ) {
    const minMatch =
      /(\d+|five|ten|fifteen|twenty|twenty[- ]five|thirty|forty[- ]five|sixty)\s*(?:minutes?|mins?|m\b)/i.exec(
        q,
      );
    const durationMin = Math.max(
      1,
      Math.min(180, (minMatch?.[1] ? parseSpokenNumber(minMatch[1]) : null) ?? 20),
    );
    return { intent: 'focusTimer', durationMin, label: 'Focus session' };
  }

  // ── 6. P1 Temporary scope filter & priority explanation ──
  const scopeOnlyMatch =
    /^(?:only\s+show|just\s+show|filter\s+to|scope\s+to)\s+(work|personal|school|all)\b/.exec(q);
  if (scopeOnlyMatch?.[1]) {
    return {
      intent: 'scopeFilter',
      scope: scopeOnlyMatch[1] as 'work' | 'personal' | 'school' | 'all',
    };
  }
  if (
    /\b(?:why\s+did\s+(?:that|this|it)\s+move\s+up|why\s+is\s+(?:that|this)\s+(?:top|first|at\s+the\s+top|urgent|prioritized)|explain\s+(?:the\s+)?priority)\b/.test(
      q,
    )
  ) {
    return { intent: 'explainPriority' };
  }

  // ── 7. P1 Meeting prep ──
  if (
    /\b(?:thirty|30|sixty|60)\s+seconds?\s+on\s+(?:my\s+)?next\s+(?:meeting|call|event)\b/.test(
      q,
    ) ||
    /\b(?:prep|brief)\s+me\s+(?:for|on)\s+(?:my\s+)?next\s+(?:meeting|call|event)\b/.test(q) ||
    /\bmeeting\s+prep\b/.test(q)
  ) {
    const durationSec = /\b(?:60|sixty)\b/.test(q) ? 60 : 30;
    return { intent: 'meetingPrep', durationSec };
  }

  // ── 8. P1 Save a note ──
  if (
    /^(?:save|take|add|create|capture)\s+(?:a\s+)?note\b/.test(q) ||
    /\bnote\s+for\s+(?:the\s+)?(.+?)\s+project\b/.test(q)
  ) {
    const trimmedNote = cleaned.replace(/[.?!]+$/, '').trim();
    const forMatch =
      /(?:save|take|add|create|capture)\s+(?:a\s+)?note\s+(?:for|in|to)\s+(?:the\s+)?([^:.,]+?)(?:\s*[:,-]\s*(.+))?$/i.exec(
        trimmedNote,
      );
    if (forMatch?.[1]) {
      const projectHint = forMatch[1].replace(/\bproject$/i, '').trim();
      const body = forMatch[2]?.trim();
      return {
        intent: 'saveNote',
        ...(projectHint ? { projectHint } : {}),
        ...(body ? { body } : {}),
      };
    }
    const directBody = trimmedNote
      .replace(/^(?:save|take|add|create|capture)\s+(?:a\s+)?note(?:\s+that|\s*:\s*|\s+)/i, '')
      .trim();
    return {
      intent: 'saveNote',
      ...(directBody ? { body: directBody } : {}),
    };
  }

  // ── 9. P0 Task capture ──
  if (
    /^(?:remind\s+me|set\s+a\s+reminder|add\s+(?:a\s+)?task|create\s+(?:a\s+)?task|remember\s+to|capture\s+task|todo\b)/.test(
      q,
    )
  ) {
    return parseCreateTask(cleaned, opts.nowMs, opts.timeZone);
  }

  // ── 10. P0 Changes since checkpoint / time ──
  if (
    /\b(?:what(?:'s|\s+has)?\s+changed|anything\s+change|any\s+changes|what\s+did\s+i\s+miss|catch\s+me\s+up|updates?\s+since)\b/.test(
      q,
    )
  ) {
    const sinceMatch = /\bsince\s+(.+?)[.!?]*$/i.exec(cleaned);
    const sinceHint = sinceMatch?.[1]?.trim();
    const sinceMs = resolveSinceHintMs(sinceHint, opts.nowMs, opts.timeZone);
    return {
      intent: 'changes',
      ...(sinceHint ? { sinceHint } : {}),
      ...(sinceMs !== undefined ? { sinceMs } : {}),
    };
  }

  // ── 11. P0 Next event ──
  if (
    /\b(?:when\s+am\s+i\s+due\s+next|what(?:'s|\s+is)\s+(?:my\s+)?next\s+(?:meeting|event|call|appointment)|when\s+is\s+(?:my\s+)?next\s+(?:meeting|event|call|appointment)|up\s+next|next\s+meeting|next\s+event)\b/.test(
      q,
    )
  ) {
    return { intent: 'nextEvent' };
  }

  // ── 12. P0 Brief ("Give me my Glance") ──
  if (
    /\b(?:give\s+me\s+(?:my\s+)?glance|my\s+glance|give\s+me\s+(?:a\s+|my\s+)?brief(?:ing)?|what\s+deserves\s+attention|what\s+needs\s+(?:me|my\s+attention)|status\s+check|daily\s+brief)\b/.test(
      q,
    )
  ) {
    const scopeOverride = /\bwork\b/.test(q)
      ? 'work'
      : /\bpersonal\b/.test(q)
        ? 'personal'
        : /\bschool\b/.test(q)
          ? 'school'
          : undefined;
    return {
      intent: 'brief',
      ...(scopeOverride ? { scopeOverride } : {}),
    };
  }

  return { intent: 'unknown', rawText: cleaned };
}
