import { describe, expect, it, vi } from 'vitest';
import { event, makeTalk, snapshot } from './wearable.test-support';
import type { WearableExecutionContext } from './wearableExecutor';

const NOW = '2026-12-25T15:00:00Z';
const T0 = Date.parse(NOW);
const review = event('ev', 'Oncology Review', T0 + 22 * 60_000);

describe('a turn that was stopped changes nothing', () => {
  it.each([
    'Remind me tomorrow at 9 am to call Sam',
    'Save a note: buy paper',
    'Pause Spotify',
    'Give me 20 minutes of focus',
  ])('%s', async (text) => {
    const createPage = vi.fn();
    const pause = vi.fn();
    const onFocusTimerStarted = vi.fn();
    let current = true;
    const talk = makeTalk(NOW);
    const read = async () => {
      current = false; // The curtain goes up while the turn is waiting.
      return [];
    };
    const context = {
      tasksGateway: { ...talk.tasks.gateway, read },
      notebookGateway: { listPages: read, createPage },
      spotifyDeps: {
        fetchStatus: async () => ({ connected: true }),
        fetchPlayback: async () => ({
          ok: true,
          data: { active: true, isPlaying: true, device: { id: 'd', name: 'Desk' } },
        }),
        fetchDevices: async () => ({ ok: true, data: await read() }),
        pause,
      },
      onFocusTimerStarted,
      isCurrent: () => current,
    } as unknown as Partial<WearableExecutionContext>;
    if (text.includes('focus')) current = false;
    await talk.say(text, {}, context).catch(() => {});
    expect(talk.tasks.all()).toEqual([]);
    expect(createPage).not.toHaveBeenCalled();
    expect(pause).not.toHaveBeenCalled();
    expect(onFocusTimerStarted).not.toHaveBeenCalled();
  });

  it('keeps no checkpoint of an answer nobody heard', async () => {
    const talk = makeTalk(NOW, { events: [review] });
    await talk.say('What changed?', {}, { isCurrent: () => false });
    expect(talk.storage.size()).toBe(0);
  });
});

describe('private answers', () => {
  it.each(['Repeat', 'More'])('are not replayed by "%s" once others may listen', async (word) => {
    const talk = makeTalk(NOW, { events: [review] });
    expect((await talk.say('When am I due next?')).spoken).toContain('Oncology');
    const replay = await talk.say(word, {}, { routeConfirmed: false });
    expect(replay.spoken).not.toContain('Oncology');
    expect(replay.status).toBe('blocked');
    expect((await talk.say('Repeat', {}, { privacyCurtain: true })).spoken).not.toContain('Onco');
  });

  it('hold no page title, step or device name where others may listen', async () => {
    const talk = makeTalk(NOW, { privateRoute: false });
    const pages = await talk.say(
      'Save a note for the studio project: buy paper',
      {},
      {
        notebookGateway: {
          listPages: async () => [
            { id: '1', title: 'Studio divorce' },
            { id: '2', title: 'Studio debts' },
          ],
          createPage: async ({ title }) => ({ id: 'n', title }),
        },
      },
    );
    expect(pages.status).toBe('needs_clarification');
    expect(pages.spoken).not.toMatch(/divorce|debts/);

    const attachmentRef = {
      id: 'a',
      mimeType: 'image/jpeg',
      byteLength: 1,
      extractedText: '1. Take the red pill.\n2. Call the clinic.',
      exifStripped: true,
      consentConfirmed: true,
      sourceKind: 'fixture',
    } as const;
    const step = await talk.say('Read the next step', { attachmentRef });
    expect(step.spoken).toBe('Step 1 of 2 is on your phone.');
    expect((await talk.say('Read the next step', { attachmentRef })).phoneCard?.lines[0]).toContain(
      'clinic',
    );

    const player = await talk.say("What's playing?", {}, {
      spotifyDeps: {
        fetchStatus: async () => ({ connected: true }),
        fetchPlayback: async () => ({
          ok: true,
          data: {
            active: true,
            isPlaying: true,
            item: { name: 'Secret song', artists: ['Nora'] },
            device: { id: 'd', name: 'Bedroom' },
          },
        }),
      },
    } as unknown as Partial<WearableExecutionContext>);
    expect(player.spoken).toBe('Spotify is playing.');
  });
});

describe('the calendar', () => {
  it('is fetched at the start of a turn that needs it, and only then', async () => {
    const loadSnapshot = vi.fn(async () => snapshot([review], T0));
    const talk = makeTalk(NOW, { context: { hubSnapshot: null, loadSnapshot } });
    await talk.say('Remind me tomorrow at 9 am to call Sam');
    expect(loadSnapshot).not.toHaveBeenCalled();
    expect((await talk.say('When am I due next?')).itemLink?.id).toBe('ev');
    expect(loadSnapshot).toHaveBeenCalledTimes(1);
  });

  it('counts as unread when no calendar is connected', async () => {
    const talk = makeTalk(NOW, { context: { hubSnapshot: { ...snapshot([], T0), sources: [] } } });
    expect((await talk.say('When am I due next?')).status).toBe('unavailable');
  });

  it('leaves no checkpoint when it could not be read, so later changes are still found', async () => {
    const talk = makeTalk(NOW, { events: [review] });
    await talk.say('What changed?');
    talk.wait(60 * 60_000);
    const down = { hubSnapshot: snapshot([], T0, 'unavailable') };
    expect((await talk.say('What changed?', {}, down)).status).toBe('unavailable');
    await talk.say('Give me my Glance', {}, down);
    const added = event('new', 'Budget', T0 + 3 * 3_600_000);
    const { spoken } = await talk.say(
      'What changed since lunch?',
      {},
      { hubSnapshot: snapshot([added], T0) },
    );
    expect(spoken).toContain('Budget was added');
    // The time that was compared with, not the "lunch" that was asked for.
    expect(spoken).toContain('Since 10:00 AM');
    expect(
      (await talk.say('What changed since lunch?', {}, { hubSnapshot: snapshot([added], T0) }))
        .spoken,
    ).toBe('Nothing changed since 11:00 AM, when I last checked.');
  });
});

describe('what is said is so', () => {
  it('one request heard twice is one task; asked again later, it is two', async () => {
    const talk = makeTalk(NOW);
    const text = 'Remind me tomorrow at 9 am to call Sam';
    await talk.say(text);
    talk.wait(4_000);
    expect((await talk.say(text)).spoken).toContain('Already saved');
    expect(talk.tasks.all()).toHaveLength(1);
    talk.wait(20_000);
    await talk.say(text);
    expect(talk.tasks.all()).toHaveLength(2);
  });

  it('only tasks due today or before are called due', async () => {
    const talk = makeTalk(NOW, { events: [review] });
    await talk.say('Remind me on March 5th at 9 am to file taxes');
    expect((await talk.say('Give me my Glance')).spoken).not.toMatch(/due|risk/);
    await talk.say('Remind me today at 5 pm to buy milk');
    expect((await talk.say('Give me my Glance')).spoken).toContain('One task is due today');
  });

  it('claims no watcher, no pause of updates, and no reason for a task it did not check', async () => {
    const talk = makeTalk(NOW, { events: [review] });
    expect((await talk.say('Only tell me if my next meeting changes')).spoken).not.toMatch(
      /watch/i,
    );
    const timer = await talk.say('Give me 20 minutes of focus');
    expect(`${timer.spoken} ${timer.phoneCard?.lines.join(' ')}`).not.toMatch(/paused|suppress/i);
    await talk.say('Remind me tomorrow at 9 am to call Sam');
    expect((await talk.say('Why did that move up?')).spoken).not.toContain('Sam');
  });

  it('a message for the meeting is a draft to copy, and nothing is sent', async () => {
    const talk = makeTalk(NOW, { events: [review] });
    const late = await talk.say("Tell them I'm running 15 minutes late");
    expect(late.phoneCard?.proposal?.content).toContain('about 15 minutes late');
    expect(late.spoken).toContain('not sent');
  });
});
