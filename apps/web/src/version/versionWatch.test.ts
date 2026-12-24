import { describe, expect, it } from 'vitest';
import { createVersionWatch, describeNotice, EVERY_MS, GAP_MS, LATER_MS } from './versionWatch';

const OWN = 'own-own-own-own0';
const NEXT = 'next-next-next-0';
const NEWER = 'newer-newer-new0';

/** A tab with a clock that only moves when told to. */
const setup = (own = OWN) => {
  let nowMs = 1_000_000;
  let visible = true;
  let timers: { at: number; fn: () => void }[] = [];
  const answer = { id: OWN as string | null, page: null as string | null, fails: false };
  const asked: number[] = [];
  let waiting: Promise<void> = Promise.resolve();
  const watch = createVersionWatch({
    own,
    now: () => nowMs,
    visible: () => visible,
    ask: async () => {
      asked.push(nowMs);
      await waiting;
      if (answer.fails) throw new Error('offline');
      return answer.id;
    },
    pageHas: async (id) => id === (answer.page ?? answer.id),
    setTimer: (fn, ms) => {
      const timer = { at: nowMs + ms, fn };
      timers = [...timers, timer];
      return timer;
    },
    clearTimer: (handle) => {
      timers = timers.filter((t) => t !== handle);
    },
  });
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
  };
  return {
    watch,
    answer,
    asked,
    settle,
    hold: (): (() => void) => {
      let release = (): void => {};
      waiting = new Promise((resolve) => {
        release = resolve;
      });
      return release;
    },
    pass: async (ms: number): Promise<void> => {
      const end = nowMs + ms;
      for (;;) {
        const next = timers.filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0];
        if (next === undefined) break;
        timers = timers.filter((t) => t !== next);
        nowMs = Math.max(nowMs, next.at);
        next.fn();
        await settle();
      }
      nowMs = end;
      await settle();
    },
    show: (next: boolean): void => {
      visible = next;
      watch.wake();
    },
  };
};

const text = (watch: ReturnType<typeof setup>['watch']): string | null =>
  describeNotice(watch.state())?.text ?? null;

describe('when it asks', () => {
  it('asks every 15 minutes while visible, and not on start', async () => {
    const t = setup();
    t.watch.start();
    await t.pass(EVERY_MS - 1);
    expect(t.asked).toHaveLength(0);
    await t.pass(1);
    expect(t.asked).toHaveLength(1);
    await t.pass(EVERY_MS * 3);
    expect(t.asked).toHaveLength(4);
  });

  it('never asks while hidden, and asks once when visible again', async () => {
    const t = setup();
    t.watch.start();
    t.show(false);
    await t.pass(EVERY_MS * 10);
    t.watch.wake(); // back online, still hidden
    await t.pass(EVERY_MS);
    expect(t.asked).toHaveLength(0);
    t.show(true);
    await t.pass(0);
    expect(t.asked).toHaveLength(1);
  });

  it('keeps a minute between two questions and makes up for a skipped one', async () => {
    const t = setup();
    t.watch.start();
    t.watch.wake();
    await t.pass(0);
    for (let i = 0; i < 5; i += 1) t.watch.wake();
    await t.pass(GAP_MS - 1);
    expect(t.asked).toHaveLength(1);
    await t.pass(1);
    expect(t.asked).toHaveLength(2);
    await t.pass(GAP_MS * 5);
    expect(t.asked).toHaveLength(2);
  });

  it('never has two questions open', async () => {
    const t = setup();
    t.watch.start();
    const release = t.hold();
    t.watch.wake();
    await t.pass(0);
    t.watch.wake();
    await t.pass(EVERY_MS * 2);
    expect(t.asked).toHaveLength(1);
    release();
    await t.settle();
    await t.pass(0);
    expect(t.asked).toHaveLength(2);
  });

  it('does nothing on a page without an id', async () => {
    const t = setup('dev');
    t.watch.start();
    t.watch.wake();
    t.watch.signedIn();
    await t.pass(EVERY_MS * 2);
    expect(t.asked).toHaveLength(0);
  });
});

describe('what it shows', () => {
  it('shows nothing for the same id', async () => {
    const t = setup();
    t.watch.start();
    await t.pass(EVERY_MS);
    expect(text(t.watch)).toBeNull();
  });

  it('tells about another id', async () => {
    const t = setup();
    t.watch.start();
    t.answer.id = NEXT;
    await t.pass(EVERY_MS);
    expect(text(t.watch)).toBe('A new version of DayFlow is ready.');
  });

  it('stays silent on a failed or odd answer, and keeps a notice that is up', async () => {
    const t = setup();
    t.watch.start();
    t.answer.fails = true;
    await t.pass(EVERY_MS);
    t.answer.fails = false;
    t.answer.id = null;
    await t.pass(EVERY_MS);
    expect(text(t.watch)).toBeNull();
    t.answer.id = NEXT;
    await t.pass(EVERY_MS);
    t.answer.fails = true;
    await t.pass(EVERY_MS);
    expect(text(t.watch)).not.toBeNull();
  });

  it('waits in the middle of a deployment until a reload would bring the new version', async () => {
    const t = setup();
    t.watch.start();
    t.answer.id = NEXT;
    t.answer.page = OWN;
    await t.pass(EVERY_MS);
    expect(text(t.watch)).toBeNull();
    t.answer.page = NEXT;
    await t.pass(EVERY_MS);
    expect(text(t.watch)).not.toBeNull();
  });

  it('takes the notice back when the release was taken back', async () => {
    const t = setup();
    t.watch.start();
    t.answer.id = NEXT;
    await t.pass(EVERY_MS);
    t.answer.id = OWN;
    await t.pass(EVERY_MS);
    expect(text(t.watch)).toBeNull();
  });
});

describe('Later', () => {
  const shown = async () => {
    const t = setup();
    t.watch.start();
    t.answer.id = NEXT;
    await t.pass(EVERY_MS);
    t.watch.later();
    expect(text(t.watch)).toBeNull();
    return t;
  };

  it('holds for a day', async () => {
    const t = await shown();
    await t.pass(LATER_MS - EVERY_MS);
    expect(text(t.watch)).toBeNull();
    await t.pass(EVERY_MS * 2);
    expect(text(t.watch)).not.toBeNull();
  });

  it('ends with the next sign-in, without waiting for an answer', async () => {
    const t = await shown();
    t.watch.signedIn();
    expect(text(t.watch)).not.toBeNull();
  });

  it('ends with an even newer version', async () => {
    const t = await shown();
    t.answer.id = NEWER;
    await t.pass(EVERY_MS);
    expect(text(t.watch)).not.toBeNull();
  });
});

describe('a part that did not load', () => {
  it('says so while no new version is known, and names the new version once it is', async () => {
    const t = setup();
    t.watch.start();
    t.answer.id = NEXT;
    t.watch.partMissing(true);
    expect(text(t.watch)).toBe('Part of DayFlow did not load. Reload to try again.');
    await t.pass(0);
    expect(text(t.watch)).toBe('A new version of DayFlow is ready.');
  });

  it('says nothing about a background part without a new version', async () => {
    const t = setup();
    t.watch.start();
    t.watch.partMissing(false);
    await t.pass(0);
    expect(t.asked).toHaveLength(1);
    expect(text(t.watch)).toBeNull();
  });

  it('comes back after Later', async () => {
    const t = setup();
    t.watch.start();
    t.watch.partMissing(true);
    t.watch.later();
    expect(text(t.watch)).toBeNull();
    t.watch.partMissing(true);
    expect(text(t.watch)).not.toBeNull();
  });
});

it('asks before text is lost, and goes back to the notice', async () => {
  const t = setup();
  t.watch.start();
  t.answer.id = NEXT;
  await t.pass(EVERY_MS);
  t.watch.askFirst(true);
  expect(describeNotice(t.watch.state())).toEqual({
    text: 'Something you typed may not be saved yet. Reloading would lose it.',
    actions: ['keep', 'force'],
  });
  t.watch.askFirst(false);
  expect(describeNotice(t.watch.state())?.actions).toEqual(['reload', 'later']);
});
