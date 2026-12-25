import { describe, expect, it } from 'vitest';
import { event, makeTalk } from './wearable.test-support';
import { parseWearableIntent } from './wearableIntentParser';

/** Friday, 25 December 2026, 10:00 in New York. */
const FRIDAY = '2026-12-25T15:00:00Z';

const savedFrom = async (text: string, now = FRIDAY, events = [] as ReturnType<typeof event>[]) => {
  const talk = makeTalk(now, { events });
  const result = await talk.say(text);
  return {
    status: result.status,
    tasks: talk.tasks.all().map((t) => ({ title: t.title, due: t.due })),
  };
};

describe('a reminder is saved with exactly the title and time that were said', () => {
  it.each([
    [
      'Remind me tomorrow at 8 am, no make that 9 am to call Sam.',
      'call Sam',
      '2026-12-26',
      '09:00',
    ],
    ['Remind me tomorrow at 8 am, no make that 9 to call Sam', 'call Sam', '2026-12-26', '09:00'],
    [
      'Remind me tomorrow at 9 am, no make that Monday to call Sam',
      'call Sam',
      '2026-12-28',
      '09:00',
    ],
    [
      'Remind me in 10 minutes, no make that 20 minutes to call Sam',
      'call Sam',
      '2026-12-25',
      '10:20',
    ],
    ['Remind me tomorrow at 9 am to call Sam, no make that Bob', 'call Bob', '2026-12-26', '09:00'],
    ['Remind me tomorrow at five thirty pm to swim', 'swim', '2026-12-26', '17:30'],
    ['Remind me at half past two in the afternoon to swim', 'swim', '2026-12-25', '14:30'],
    ['Remind me tomorrow at 5 p.m. to swim', 'swim', '2026-12-26', '17:00'],
    ['Remind me tomorrow morning at nine to swim', 'swim', '2026-12-26', '09:00'],
    ['Remind me tonight at nine to swim', 'swim', '2026-12-25', '21:00'],
    ['Remind me on January 5th at 9 am to pay rent', 'pay rent', '2027-01-05', '09:00'],
    ['Remind me on the 5th of January at 9 am to pay rent', 'pay rent', '2027-01-05', '09:00'],
    ['Remind me in 2 days to pay rent', 'pay rent', '2026-12-27', null],
    ['Remind me in a week at noon to pay rent', 'pay rent', '2027-01-01', '12:00'],
    ['Remind me the day after tomorrow at 9 am to pay rent', 'pay rent', '2026-12-27', '09:00'],
    ['Remind me in an hour and a half to pay rent', 'pay rent', '2026-12-25', '11:30'],
    [
      'Remind me tomorrow at 9 am to buy tickets for Friday',
      'buy tickets for Friday',
      '2026-12-26',
      '09:00',
    ],
    ['Remind me tomorrow to call Sam at 4 pm', 'call Sam', '2026-12-26', '16:00'],
    ['Add a task to fix the spotify integration', 'fix the spotify integration', null, null],
    ['Add a task to buy sun cream', 'buy sun cream', null, null],
    ['Remind me to read the next step of the plan', 'read the next step of the plan', null, null],
    ["Add a task to prepare tomorrow's agenda", "prepare tomorrow's agenda", null, null],
    ['Add a task to call the wed planner', 'call the wed planner', null, null],
    ['Add task renew passport tomorrow high priority', 'renew passport', '2026-12-26', null],
  ])('%s', async (text, title, date, time) => {
    expect(await savedFrom(text)).toEqual({
      status: 'saved',
      tasks: [{ title, due: date === null ? null : { date, time } }],
    });
  });
});

describe('what is not clear is asked, and nothing is saved', () => {
  it.each([
    'Remind me at 9 am to call Sam',
    'Remind me tomorrow at nine to call Sam',
    'Remind me next week to call Sam',
    'Remind me this weekend to call Sam',
    'Remind me on the 5th to call Sam',
    'Remind me on 3/4 to call Sam',
    'Remind me in March to call Sam',
    'Remind me on February 30th to call Sam',
    'Remind me every Monday at 9 am to call Sam',
    'Remind me on Friday at 5 pm to call Sam',
    'Remind me tonight to call Sam',
    'Remind me in 3 months to call Sam',
    'Remind me after lunch to call Sam',
    'Remind me 2 days before the trip to pack',
    'Remind me tomorrow or Monday at 9 am to call Sam',
    'Remind me in two and a quarter hours to call Sam',
  ])('%s', async (text) => {
    expect(await savedFrom(text)).toEqual({ status: 'needs_clarification', tasks: [] });
  });

  it('"next Friday" on a Wednesday can mean two days, on a Saturday only one', async () => {
    const wednesday = makeTalk('2026-12-23T15:00:00Z');
    const asked = await wednesday.say('Remind me next Friday at 2 pm to pay rent');
    expect(asked.status).toBe('needs_clarification');
    expect(asked.clarification?.options.slice(0, 2).map((o) => o.label)).toEqual([
      'Fri, Dec 25',
      'Fri, Jan 1',
    ]);
    await wednesday.say('the second one');
    expect(wednesday.tasks.all()).toMatchObject([
      { title: 'pay rent', due: { date: '2027-01-01', time: '14:00' } },
    ]);
    expect(
      await savedFrom('Remind me next Friday at 2 pm to pay rent', '2026-12-26T15:00:00Z'),
    ).toEqual({
      status: 'saved',
      tasks: [{ title: 'pay rent', due: { date: '2027-01-01', time: '14:00' } }],
    });
  });

  it('an answer completes the reminder and keeps what was said before', async () => {
    const talk = makeTalk(FRIDAY);
    await talk.say('Remind me next week to call Sam');
    expect((await talk.say('Tuesday at nine')).status).toBe('needs_clarification');
    await talk.say('pm');
    expect(talk.tasks.all()).toMatchObject([
      { title: 'call Sam', due: { date: '2026-12-29', time: '21:00' } },
    ]);
  });

  it('a time that has passed is offered for tomorrow', async () => {
    const talk = makeTalk(FRIDAY);
    const asked = await talk.say('Remind me at 9 am to call Sam');
    const first = asked.clarification?.options[0];
    await talk.say(first?.label ?? '', { selectedOptionId: first?.id ?? '' } as object);
    expect(talk.tasks.all()).toMatchObject([{ due: { date: '2026-12-26', time: '09:00' } }]);
  });
});

describe('minutes before an event', () => {
  const standup = event('a', 'Standup', '2026-12-25T15:30:00Z');
  const dentist = event('b', 'Dentist appointment', '2026-12-25T19:00:00Z');

  it('attach to the event that was named, not to the next one', async () => {
    expect(
      await savedFrom('Remind me 10 minutes before the dentist to bring the form', FRIDAY, [
        standup,
        dentist,
      ]),
    ).toEqual({
      status: 'saved',
      tasks: [{ title: 'bring the form', due: { date: '2026-12-25', time: '13:50' } }],
    });
  });

  it('are asked about when no event matches', async () => {
    const talk = makeTalk(FRIDAY, { events: [standup] });
    const asked = await talk.say('Remind me 10 minutes before the dentist to bring the form');
    expect(asked.status).toBe('needs_clarification');
    expect(talk.tasks.all()).toEqual([]);
    await talk.say('', { text: 'x', selectedOptionId: 'a' } as object);
    expect(talk.tasks.all()).toMatchObject([{ due: { date: '2026-12-25', time: '10:20' } }]);
  });

  it('skip a meeting that already runs, and ask when the moment has passed', async () => {
    const running = event('r', 'Retro', '2026-12-25T14:50:00Z');
    expect(
      await savedFrom('Remind me five minutes before to bring notes', FRIDAY, [running, standup]),
    ).toMatchObject({ tasks: [{ due: { date: '2026-12-25', time: '10:25' } }] });
    const soon = event('s', 'Sync', '2026-12-25T15:03:00Z');
    expect(await savedFrom('Remind me five minutes before to bring notes', FRIDAY, [soon])).toEqual(
      { status: 'needs_clarification', tasks: [] },
    );
  });
});

describe('the days the clocks change in New York', () => {
  it('asks about an hour that is skipped', async () => {
    const now = '2027-03-13T15:00:00Z';
    expect(await savedFrom('Remind me tomorrow at 2:30 am to check the server', now)).toEqual({
      status: 'needs_clarification',
      tasks: [],
    });
    expect(await savedFrom('Remind me tomorrow at 3:30 am to check the server', now)).toMatchObject(
      {
        tasks: [{ due: { date: '2027-03-14', time: '03:30' } }],
      },
    );
  });

  it('says that the first of two equal hours is meant', async () => {
    const talk = makeTalk('2026-10-31T15:00:00Z');
    const result = await talk.say('Remind me tomorrow at 1:30 am to check the server');
    expect(talk.tasks.all()).toMatchObject([{ due: { date: '2026-11-01', time: '01:30' } }]);
    expect(JSON.stringify(result.phoneCard)).toContain('first');
  });

  it('counts minutes across the change, and asks when the clock cannot say which hour', async () => {
    // 00:30 EDT. Three hours later it is 02:30 EST; 90 minutes later 01:00 comes for the second time.
    const now = '2026-11-01T04:30:00Z';
    expect(await savedFrom('Remind me in 3 hours to check the server', now)).toMatchObject({
      tasks: [{ due: { date: '2026-11-01', time: '02:30' } }],
    });
    expect((await savedFrom('Remind me in 90 minutes to check the server', now)).tasks).toEqual([]);
  });
});

describe('which command is meant', () => {
  const intent = (text: string): string =>
    parseWearableIntent(text, { nowMs: Date.parse(FRIDAY), timeZone: 'UTC' }).intent;

  it.each([
    ['Add a task to pause Spotify after the party', 'createTask'],
    ['Remind me to ask what changed', 'createTask'],
    ['Save a note: next step is the budget', 'saveNote'],
    ['the spotify bill is due', 'unknown'],
    ['Pause Spotify', 'spotifyControl'],
    ['Only tell me if my next meeting changes', 'unknown'],
  ])('%s', (text, expected) => {
    expect(intent(text)).toBe(expected);
  });

  it('keeps every word of a note', () => {
    expect(
      parseWearableIntent('Save a note: the price is 5, no make that 6 dollars', {
        nowMs: 0,
        timeZone: 'UTC',
      }),
    ).toEqual({ intent: 'saveNote', body: 'the price is 5, no make that 6 dollars' });
    expect(
      parseWearableIntent('Save a note for Sam needs the key by five', {
        nowMs: 0,
        timeZone: 'UTC',
      }),
    ).toEqual({ intent: 'saveNote', body: 'for Sam needs the key by five' });
  });
});

describe('choosing between two events', () => {
  // 12:45 and 13:00 in New York.
  const events = [
    event('review', 'Review', '2026-12-25T17:45:00Z'),
    event('call', 'Call', '2026-12-25T18:00:00Z'),
  ];

  it('goes by the option that was pressed, or by what tells them apart', async () => {
    for (const reply of ['the 1:00 PM Call', 'the second one', 'call']) {
      const talk = makeTalk(FRIDAY, { events });
      await talk.say('When am I due next?');
      expect((await talk.say(reply)).itemLink?.id, reply).toBe('call');
    }
    const talk = makeTalk(FRIDAY, { events });
    await talk.say('When am I due next?');
    const pressed = await talk.say('the 1:00 PM Call', { selectedOptionId: 'review' } as object);
    expect(pressed.itemLink?.id).toBe('review');
  });
});
