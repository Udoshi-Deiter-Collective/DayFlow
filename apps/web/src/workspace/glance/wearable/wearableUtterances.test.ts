import { describe, expect, it } from 'vitest';
import { event, makeTalk } from './wearable.test-support';
import type { WearableExecutionContext } from './wearableExecutor';

/**
 * Fifty things to say, one by one: the exact answer, and exactly what is in the task list after it.
 * It is Sunday, 1 November 2026, 09:00 in New York, the day the clocks went back.
 */
const NOW = '2026-11-01T14:00:00Z';
const T0 = Date.parse(NOW);
const review = event('ev-1', 'Design Review', T0 + 25 * 60_000);
const call = event('ev-2', 'Call', T0 + 35 * 60_000);

interface Case {
  readonly say: string;
  readonly status: string;
  readonly spoken: string;
  /** Title and time of the one task that is saved; without it, none may be. */
  readonly task?: readonly [title: string, due: string | null];
  readonly before?: readonly string[];
  readonly calendar?: 'empty' | 'overlap';
  readonly photo?: string;
}

const BRIEF = 'Design Review is in 25 minutes.';
const NEXT = 'Design Review is at 9:25 AM, in 25 minutes.';
/** Glance cannot limit an answer to one part of life, so it does not act as if it could. */
const HELP = 'Try asking for your Glance, what changed, your next meeting, or a reminder.';
const TRACK = 'Tracking changes from now. Your next meeting is in 25 minutes.';
const saved = (what: string, when: string, extra = ''): string =>
  `Saved: ${what} for ${when}.${extra} Say undo to remove it.`;

const CASES: readonly Case[] = [
  { say: 'Give me my Glance.', status: 'ok', spoken: BRIEF },
  { say: 'uh hey glance give me my brief please', status: 'ok', spoken: BRIEF },
  { say: 'What deserves attention right now?', status: 'ok', spoken: BRIEF },
  { say: 'status check', status: 'ok', spoken: BRIEF },
  { say: 'Give me my work brief', status: 'needs_clarification', spoken: HELP },
  { say: 'What changed?', status: 'ok', spoken: TRACK },
  { say: 'What changed since lunch?', status: 'ok', spoken: TRACK },
  { say: 'um anything change since this morning?', status: 'ok', spoken: TRACK },
  {
    say: 'What did I miss since 2 hours ago?',
    before: ['What changed?'],
    status: 'ok',
    spoken: 'Nothing changed since 9:00 AM, when I last checked.',
  },
  { say: 'catch me up please', status: 'ok', spoken: TRACK },
  { say: 'When am I due next?', status: 'ok', spoken: NEXT },
  { say: "What's my next meeting?", status: 'ok', spoken: NEXT },
  {
    say: 'up next',
    calendar: 'empty',
    status: 'ok',
    spoken: 'I found no upcoming events in your calendar.',
  },
  {
    say: 'When am I due next?',
    calendar: 'overlap',
    status: 'needs_clarification',
    spoken: 'Two events overlap. the 9:25 AM Design Review or the 9:35 AM Call?',
  },
  {
    say: 'the 9:35 one',
    before: ['When am I due next?'],
    calendar: 'overlap',
    status: 'ok',
    spoken: 'Call is at 9:35 AM, in 35 minutes. It overlaps another event.',
  },
  {
    say: 'Remind me five minutes before to bring the prototype.',
    status: 'saved',
    spoken: saved('bring the prototype', 'Sun, Nov 1 at 9:20 AM', ' Fixed time.'),
    task: ['bring the prototype', '2026-11-01 09:20'],
  },
  {
    say: 'Remind me tomorrow at nine to call the printer.',
    status: 'needs_clarification',
    spoken: '9:00 AM or 9:00 PM?',
  },
  {
    say: 'PM',
    before: ['Remind me tomorrow at nine to call the printer.'],
    status: 'saved',
    spoken: saved('call the printer', 'Mon, Nov 2 at 9:00 PM'),
    task: ['call the printer', '2026-11-02 21:00'],
  },
  {
    say: 'Remind me tomorrow at 9 am to call the printer.',
    status: 'saved',
    spoken: saved('call the printer', 'Mon, Nov 2 at 9:00 AM'),
    task: ['call the printer', '2026-11-02 09:00'],
  },
  {
    say: 'Remind me next Friday at 2pm to submit expenses.',
    status: 'needs_clarification',
    spoken: 'Fri, Nov 6 or Fri, Nov 13?',
  },
  {
    say: 'Remind me in 15 minutes to check the oven.',
    status: 'saved',
    spoken: saved('check the oven', 'Sun, Nov 1 at 9:15 AM'),
    task: ['check the oven', '2026-11-01 09:15'],
  },
  {
    say: 'Remind me tomorrow at 8 am, no make that 9 am to call Sam.',
    status: 'saved',
    spoken: saved('call Sam', 'Mon, Nov 2 at 9:00 AM'),
    task: ['call Sam', '2026-11-02 09:00'],
  },
  {
    say: 'Add task renew passport tomorrow high priority',
    status: 'saved',
    spoken: saved('renew passport', 'Mon, Nov 2', ' No reminder time.'),
    task: ['renew passport', '2026-11-02 -'],
  },
  {
    say: 'Remind me at 14:30 to send the contract',
    status: 'saved',
    spoken: saved('send the contract', 'Sun, Nov 1 at 2:30 PM'),
    task: ['send the contract', '2026-11-01 14:30'],
  },
  {
    say: 'um set a reminder in half an hour to stretch',
    status: 'saved',
    spoken: saved('stretch', 'Sun, Nov 1 at 9:30 AM'),
    task: ['stretch', '2026-11-01 09:30'],
  },
  {
    say: 'Remind me at noon to take lunch',
    status: 'saved',
    spoken: saved('take lunch', 'Sun, Nov 1 at 12:00 PM'),
    task: ['take lunch', '2026-11-01 12:00'],
  },
  {
    say: 'Add a task to fix the spotify integration',
    status: 'saved',
    spoken: 'Saved: fix the spotify integration. No reminder time. Say undo to remove it.',
    task: ['fix the spotify integration', null],
  },
  { say: 'Stop', status: 'ok', spoken: 'Stopped.' },
  {
    say: 'Cancel',
    before: ['Remind me tomorrow at nine to call the printer.'],
    status: 'ok',
    spoken: 'Canceled.',
  },
  { say: 'Repeat', before: ['When am I due next?'], status: 'ok', spoken: NEXT },
  { say: 'Repeat', status: 'stale', spoken: 'There is nothing recent to repeat.' },
  {
    say: 'More',
    before: ['When am I due next?'],
    status: 'ok',
    spoken: 'Starts at 9:25 AM (in 25 minutes)',
  },
  {
    say: 'Open on phone',
    before: ['When am I due next?'],
    status: 'ok',
    spoken: 'Opened Design Review on your phone.',
  },
  {
    say: 'Undo',
    before: ['Remind me at noon to take lunch'],
    status: 'ok',
    spoken: 'Undone. Removed the task you just added.',
  },
  { say: 'Undo', status: 'stale', spoken: 'Nothing recent to undo.' },
  {
    say: 'Save a note for the studio project.',
    status: 'needs_clarification',
    spoken: 'What should the note say?',
  },
  {
    say: 'Save a note for the studio project: order matte paper.',
    status: 'saved',
    spoken: 'Saved note to Studio Project — Voice note. Say open on phone to edit.',
  },
  {
    say: 'Give me thirty seconds on my next meeting.',
    status: 'ok',
    spoken: 'Your next meeting is at 9:25 AM. No matching unresolved tasks found.',
  },
  {
    say: 'Why did that move up?',
    status: 'ok',
    spoken: 'There is nothing on your board to explain.',
  },
  { say: 'Only show work', status: 'needs_clarification', spoken: HELP },
  { say: 'Pause Spotify.', status: 'ok', spoken: 'Paused Spotify on Desk.' },
  { say: "What's playing?", status: 'ok', spoken: 'Playing Daybreak by Nora on Desk.' },
  { say: 'Skip track on Spotify', status: 'ok', spoken: 'Skipped to the next track on Desk.' },
  {
    say: 'Give me 20 minutes of focus.',
    status: 'saved',
    spoken: 'Started a 20-minute focus timer.',
  },
  { say: 'Focus for thirty minutes', status: 'saved', spoken: 'Started a 30-minute focus timer.' },
  {
    say: 'Save this event.',
    photo: 'Design Demo Night\nNov 12, 2026\n6:30 pm\nVenue: Foundry Studio',
    status: 'needs_review',
    spoken: 'The event is drafted for you to copy. Nothing is in your calendar yet.',
  },
  {
    say: 'Pull out my action items.',
    photo: '- Review Q4 budget\n- Send prototype specs to Alex',
    status: 'needs_review',
    spoken: 'Found 2 candidate action items. Pick which are yours on your phone.',
  },
  {
    say: 'Read the next step.',
    photo: '1. Preheat oven to 375.\n2. Whisk eggs and flour.',
    status: 'ok',
    spoken: 'Step 1: Preheat oven to 375.',
  },
  {
    say: 'Let them know I am 15 minutes late',
    status: 'needs_review',
    spoken: 'The message is written but not sent. Copy it on your phone and send it yourself.',
  },
  {
    say: 'Show the next two things.',
    calendar: 'overlap',
    status: 'ok',
    spoken: '9:25 AM: Design Review. 9:35 AM: Call',
  },
];

const spotifyDeps = {
  fetchStatus: async () => ({ connected: true }),
  fetchPlayback: async () => ({
    ok: true,
    data: {
      active: true,
      isPlaying: true,
      item: { name: 'Daybreak', artists: ['Nora'] },
      device: { id: 'd', name: 'Desk' },
    },
  }),
  fetchDevices: async () => ({ ok: true, data: [{ id: 'd', name: 'Desk' }] }),
  pause: async () => ({ ok: true }),
  next: async () => ({ ok: true }),
} as unknown as WearableExecutionContext['spotifyDeps'];

describe('fifty things to say', () => {
  it('are fifty', () => expect(CASES).toHaveLength(50));

  it.each(CASES)('$say ($status)', async (c) => {
    const talk = makeTalk(NOW, {
      events: c.calendar === 'empty' ? [] : c.calendar === 'overlap' ? [review, call] : [review],
      context: {
        ...(spotifyDeps ? { spotifyDeps } : {}),
        notebookGateway: {
          listPages: async () => [{ id: 'p', title: 'Studio Project' }],
          createPage: async ({ title }) => ({ id: 'new', title }),
        },
      },
    });
    for (const said of c.before ?? []) await talk.say(said);
    const result = await talk.say(
      c.say,
      c.photo === undefined
        ? {}
        : {
            attachmentRef: {
              id: 'a',
              mimeType: 'image/jpeg',
              byteLength: 1,
              extractedText: c.photo,
              exifStripped: true,
              consentConfirmed: true,
              sourceKind: 'fixture',
            },
          },
    );
    expect({ status: result.status, spoken: result.spoken }).toEqual({
      status: c.status,
      spoken: c.spoken,
    });
    expect(result.spoken.split(/\s+/).length).toBeLessThanOrEqual(25);
    const list = talk.tasks.all().filter((t) => t.deletedAt === null);
    expect(
      list.map((t) => [t.title, t.due === null ? null : `${t.due.date} ${t.due.time ?? '-'}`]),
    ).toEqual(c.task ? [c.task] : []);
  });
});
