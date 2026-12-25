/**
 * Which allowlisted command an utterance is, decided on this device without a model or a network.
 * Tasks and notes are matched before anything else, so that no word inside them starts something.
 */

import type {
  SpokenDueSpec,
  WearableClarificationContext,
  WearableClarificationOption,
  WearableParsedIntent,
} from './wearableContract';
import {
  type FoundTime,
  findDate,
  findTime,
  localPartsInTimeZone,
  mergeDue,
  parseSpokenDue,
  parseSpokenNumber,
} from './wearableDates';

const TASK =
  /^(?:remind me|set (?:a |another )?reminder|add (?:a |another |a new |new )?(?:task|reminder)|create (?:a |a new |new )?(?:task|reminder)|remember to|capture (?:a )?task|to-?do)\b/i;
const NOTE = /^(?:(?:save|take|add|create|capture|make) (?:a |another |a new )?)?note\b/i;
const CORRECTION =
  /[,\s]*\b(?:no[,\s]+make that|no[,\s]+actually|actually[,\s]+make that|wait[,\s]+make that|sorry[,\s]+make that)[,\s]+(.+)$/i;
const COUNT = /^(?:in )?((?:half an?|[\w-]+) (?:minutes?|mins?|hours?|hrs?|days?|weeks?))\b/i;

const join = (...parts: readonly string[]): string => parts.join(' ').replace(/\s+/g, ' ').trim();
const swap = (text: string, m: RegExpExecArray, by: string): string =>
  join(text.slice(0, m.index), by, text.slice(m.index + m[0].length));

/** Without the greeting and the courtesies around a command. */
export function normalizeUtterance(raw: string): string {
  return raw
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(
      /^(?:(?:um|uh|er|okay|ok|hey|hi|please|glance|(?:can|could|would|will) you)[,\s]+)+/i,
      '',
    )
    .replace(/[,\s]+(?:please|thanks|thank you)[.?!]*$/i, '')
    .trim();
}

const spokenTime = (found: FoundTime, inherited: FoundTime | null): string =>
  found.meridiem === null && inherited?.meridiem != null
    ? `${found.match[0].trim()} ${inherited.meridiem === 'night' ? 'at night' : inherited.meridiem}`
    : found.match[0].trim();

/** "tomorrow at 8, no make that 9 to call Sam": only the 8 is replaced. */
function applyTaskCorrection(text: string, nowMs: number, timeZone: string): string {
  const m = CORRECTION.exec(text);
  if (m?.[1] === undefined) return text;
  const before = text.slice(0, m.index).replace(/[,\s-]+$/, '');
  if (TASK.test(m[1])) return m[1];
  const now = localPartsInTimeZone(nowMs, timeZone);
  const count = COUNT.exec(m[1]);
  if (count?.[1] !== undefined && parseSpokenNumber(count[1].split(' ')[0] ?? '') !== null) {
    const old = /\b[\w-]+ (?:minutes?|mins?|hours?|hrs?|days?|weeks?)\b/i.exec(before);
    const rest = m[1].slice(count[0].length);
    if (old !== null) return join(swap(before, old, count[1]), rest);
  }

  let kept = before;
  let rest = m[1];
  for (let i = 0; i < 2; i += 1) {
    const bare = /^(?:\d{1,2}|[a-z]+)(?= to\b|[.?!]*$)/i.exec(rest);
    const asTime =
      bare !== null && parseSpokenNumber(bare[0]) !== null ? `at ${rest}` : rest.trimStart();
    const time = findTime(asTime);
    const day = findDate(asTime, now);
    if (time !== null && time.match.index === 0) {
      const old = findTime(kept);
      const said = spokenTime(time, old);
      const words = /^(?:at|by|noon|mid)/i.test(said) ? said : `at ${said}`;
      kept = old === null ? join(kept, words) : swap(kept, old.match, words);
      rest = asTime.slice(time.match[0].length).trimStart();
    } else if (day !== null && day.match.index === 0) {
      const old = findDate(kept, now);
      kept = old === null ? join(kept, day.match[0]) : swap(kept, old.match, day.match[0]);
      rest = asTime.slice(day.match[0].length).trimStart();
    } else {
      break;
    }
  }
  if (kept !== before) return join(kept, rest);
  // Neither a time nor a day: as many words at the end are replaced as were said instead.
  const words = kept.split(' ');
  return join(...words.slice(0, Math.max(2, words.length - rest.split(' ').length)), rest);
}

const cleanTitle = (text: string): string =>
  text
    .replace(/^[,.:\s-]+|[,.?!\s-]+$/g, '')
    .replace(/^(?:to|that|about|for)\s+/i, '')
    .replace(/\s+(?:at|on|by)$/i, '')
    .replace(/\s+/g, ' ')
    .trim();

function parseCreateTask(text: string, nowMs: number, timeZone: string): WearableParsedIntent {
  const spoken = applyTaskCorrection(text, nowMs, timeZone)
    .replace(TASK, '')
    .replace(/^[\s:,-]+|[.?!\s]+$/g, '');
  const urgent = /\b(?:high priority|urgent|asap|critical)\b/i;
  const minor = /\blow priority\b/i;
  const priority = urgent.test(spoken) ? 'high' : minor.test(spoken) ? 'low' : 'normal';
  const words = join(spoken.replace(urgent, ' ').replace(minor, ' '));

  const read = (): { readonly due: SpokenDueSpec; readonly title: string } => {
    const whole = parseSpokenDue(words, nowMs, timeZone);
    // "Remind me <when> to <what>": a day inside <what> belongs to the task.
    const split = /^(\S.*?) to (.+)$/i.exec(words);
    if (split?.[1] === undefined || split[2] === undefined || /^to /i.test(words)) {
      return { due: whole.due, title: whole.rest };
    }
    const lead = parseSpokenDue(split[1], nowMs, timeZone);
    if (lead.due.kind === 'none' || lead.rest.replace(/[,.\s-]/g, '') !== '') {
      return { due: whole.due, title: whole.rest };
    }
    const open =
      lead.due.kind === 'unclear' || (lead.due.kind === 'wall_clock' && lead.due.time === null);
    if (open && whole.due.kind === 'wall_clock' && whole.due.time !== null) {
      return { due: whole.due, title: whole.rest };
    }
    return { due: lead.due, title: split[2] };
  };
  const { due, title } = read();
  const hint = due.kind === 'relative_to_event' ? (due.eventHint ?? '') : '';
  return { intent: 'createTask', title: cleanTitle(title) || hint || 'Follow up', due, priority };
}

function parseSaveNote(text: string): WearableParsedIntent {
  const words = text
    .replace(NOTE, '')
    .replace(/[.?!\s]+$/, '')
    .trim();
  const named = /^(?:for|in|to) (?:the )?([^:.,]+?)(?: project)?\s*(?:[:,-]\s*(.+))?$/i.exec(words);
  // A name is short, ends in "project" or has a colon behind it. Everything else is the note itself.
  const isName =
    named?.[1] !== undefined &&
    (named[2] !== undefined || / project$/i.test(words) || named[1].split(' ').length <= 3);
  if (isName && named?.[1] !== undefined) {
    return {
      intent: 'saveNote',
      projectHint: named[1].trim(),
      ...(named[2] ? { body: named[2].trim() } : {}),
    };
  }
  const body = words.replace(/^(?:that\s+|[:,-]\s*)/i, '').trim();
  return { intent: 'saveNote', ...(body ? { body } : {}) };
}

export type ClarificationReply =
  | { readonly matched: 'cancel' }
  | { readonly matched: 'expired' }
  | { readonly matched: 'option'; readonly option: WearableClarificationOption }
  | { readonly matched: 'due'; readonly due: SpokenDueSpec }
  | { readonly matched: 'note_body'; readonly body: string }
  | { readonly matched: 'none' };

const ORDINALS: readonly RegExp[] = [
  /^(?:the )?(?:first|1st|option (?:1|one)|number (?:1|one)|1|one)(?: one)?$/,
  /^(?:the )?(?:second|2nd|option (?:2|two)|number (?:2|two)|2|two)(?: one)?$/,
  /^(?:the )?(?:third|3rd|option (?:3|three)|number (?:3|three)|3|three)(?: one)?$/,
];
const FILLER = new Set(['the', 'a', 'an', 'one', 'at', 'on', 'my', 'please', 'event', 'pm', 'am']);

const wordsOf = (text: string): readonly string[] =>
  text
    .toLowerCase()
    .split(/[^\p{L}\p{N}:]+/u)
    .filter((w) => w !== '' && !FILLER.has(w));

/** A bare "yes" never chooses, and neither does a reply that fits two options equally well. */
export function matchClarificationReply(
  rawText: string,
  clarification: WearableClarificationContext,
  nowMs: number,
  timeZone: string,
): ClarificationReply {
  const said = normalizeUtterance(rawText).replace(/[.!?]+$/, '');
  const norm = said.toLowerCase();
  if (/^(?:cancel|never\s*mind|forget it|stop|abort|no thanks|discard)$/.test(norm)) {
    return { matched: 'cancel' };
  }
  if (nowMs >= clarification.expiresAtMs) return { matched: 'expired' };
  if (/^(?:yes|yeah|yep|yup|sure|ok|okay|do it|confirm|go ahead)$/.test(norm)) {
    return { matched: 'none' };
  }
  if (clarification.kind === 'note_body') {
    return said === '' ? { matched: 'none' } : { matched: 'note_body', body: said };
  }
  const { options, originalIntent } = clarification;
  if (clarification.kind === 'due' && originalIntent.intent === 'createTask') {
    const half = /^(?:in the )?(?:(a ?m|morning)|(p ?m|afternoon|evening))$/.exec(
      norm.replaceAll('.', ''),
    );
    const byHalf = half && options.find((o) => o.id === (half[1] === undefined ? 'pm' : 'am'));
    if (byHalf) return { matched: 'option', option: byHalf };
    if (/^(?:no|without a) (?:date|time)$/.test(norm)) {
      return { matched: 'due', due: { kind: 'none' } };
    }
    const hasOrdinal = originalIntent.due.kind !== 'wall_clock' || originalIntent.due.time !== null;
    const isNumber = parseSpokenNumber(norm) !== null && !(hasOrdinal && options.length > 1);
    const { due } = parseSpokenDue(isNumber ? `at ${norm}` : said, nowMs, timeZone);
    if (due.kind !== 'none') return { matched: 'due', due: mergeDue(originalIntent.due, due) };
  }
  const byOrdinal = options[ORDINALS.findIndex((r) => r.test(norm))];
  if (byOrdinal !== undefined) return { matched: 'option', option: byOrdinal };

  const heard = wordsOf(norm);
  const scored = options
    .map((option) => {
      const own = new Set(wordsOf(`${option.label} ${option.spokenLabel}`));
      return { option, score: heard.filter((w) => own.has(w)).length };
    })
    .sort((a, b) => b.score - a.score);
  const [best, next] = scored;
  return best !== undefined && best.score > (next?.score ?? 0)
    ? { matched: 'option', option: best.option }
    : { matched: 'none' };
}

export function parseWearableIntent(
  rawText: string,
  opts: { readonly nowMs: number; readonly timeZone: string; readonly hasAttachment?: boolean },
): WearableParsedIntent {
  const heard = normalizeUtterance(rawText);
  if (heard === '') return { intent: 'unknown', rawText };
  if (TASK.test(heard)) return parseCreateTask(heard, opts.nowMs, opts.timeZone);
  // A note keeps the words as they were said, corrections included.
  if (NOTE.test(heard)) return parseSaveNote(heard);
  const cleaned = CORRECTION.exec(heard)?.[1] ?? heard;
  const q = cleaned.toLowerCase();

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

  // Nothing watches the calendar, so this must not sound as if something did.
  if (/\b(?:tell|alert|warn|notify)\s+me\b.*\bif\b|\blet\s+me\s+know\s+if\b|^watch\b/.test(q)) {
    return { intent: 'unknown', rawText: cleaned };
  }

  // ── 2. P3 Display card ──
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
    /\b(?:tell\s+them|let\s+them\s+know|message\s+them|text\s+them|email\s+them)\b.*\b(?:running\s+late|be\s+late|delayed|minutes?\s+late)\b/.test(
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
  // Only a command that begins with its verb may touch playback.
  if (
    /^(?:pause|play|resume|start|continue|skip|next|previous|stop)\b/.test(q) &&
    /\b(?:spotify|music|playback|song|track)\b/.test(q)
  ) {
    const deviceHint = /\bon\s+(?!spotify\b)(.+?)[.!?]*$/i.exec(cleaned)?.[1]?.trim();
    const command = /^(?:pause|stop)\b/.test(q)
      ? 'pause'
      : /^(?:next|skip)\b/.test(q)
        ? 'next'
        : /^previous\b/.test(q)
          ? 'previous'
          : 'play';
    return { intent: 'spotifyControl', command, ...(deviceHint ? { deviceHint } : {}) };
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

  // ── 6. P1 Priority explanation ──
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

  // ── 10. P0 Changes since checkpoint / time ──
  if (
    /\b(?:what(?:'s|\s+has)?\s+changed|anything\s+change|any\s+changes|what\s+did\s+i\s+miss|catch\s+me\s+up|updates?\s+since)\b/.test(
      q,
    )
  ) {
    return { intent: 'changes' };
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
    return { intent: 'brief' };
  }

  return { intent: 'unknown', rawText: cleaned };
}
