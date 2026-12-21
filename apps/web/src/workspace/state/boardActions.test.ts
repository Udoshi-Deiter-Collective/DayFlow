import type { InteractionKind } from '@dayflow/core';
import type { BoardActionEntry, MutedTopic, StoredInteractionEvent } from '@dayflow/store';
import { describe, expect, it, type Mock, vi } from 'vitest';
import {
  type BoardActionDb,
  type BoardActionDeps,
  createBoardActions,
  HUB_REFUSAL,
  MUTE_MS,
  OFFLINE_NOTICE,
  SNOOZE_MS,
} from './boardActions';
import type { WorkspaceWatch } from './boardModel';

const NOW = 1_781_524_800_000;
const HOUR = 3_600_000;

const deepFreeze = <T>(value: T): T => {
  if (typeof value === 'object' && value !== null) {
    for (const v of Object.values(value)) deepFreeze(v);
    Object.freeze(value);
  }
  return value;
};

const WATCHES: readonly WorkspaceWatch[] = [
  {
    id: 'world',
    name: 'World news',
    kind: 'World news',
    source: 'World desk',
    mode: 'Daily brief',
  },
  { id: 'social', name: 'Social', kind: 'Social', source: 'Social desk', mode: 'Board only' },
  { id: 'tech', name: 'Tech & work', kind: 'Tech', source: 'Tech desk', mode: 'Daily brief' },
  { id: 'culture', name: 'Culture', kind: 'Culture', source: 'Culture desk', mode: 'Daily brief' },
  {
    id: 'fintech',
    name: 'Fintech & money',
    kind: 'Fintech',
    source: 'Markets desk',
    mode: 'Daily brief',
    pinned: true,
  },
];

interface Harness {
  readonly actions: ReturnType<typeof createBoardActions>;
  readonly ledger: BoardActionEntry[];
  readonly mutes: MutedTopic[];
  readonly appendedInteractions: StoredInteractionEvent[];
  readonly interactions: [string, InteractionKind][];
  readonly intents: string[][];
  readonly undos: { text: string; reason: string; run: () => void }[];
  readonly plains: string[];
  readonly clock: { t: number };
  watches(): readonly WorkspaceWatch[];
  muted(): Readonly<Record<string, number>>;
  readonly commitWatches: Mock<(next: readonly WorkspaceWatch[]) => void>;
  readonly commitMuted: Mock<(next: Readonly<Record<string, number>>, reason?: string) => void>;
}

interface HarnessOptions {
  readonly db?: BoardActionDb | null | 'failing' | 'throwing';
  readonly engine?: boolean;
  readonly muted?: Record<string, number>;
  readonly watches?: readonly WorkspaceWatch[];
}

const harness = (opts: HarnessOptions = {}): Harness => {
  let watches: readonly WorkspaceWatch[] = deepFreeze(
    (opts.watches ?? WATCHES).map((w) => ({ ...w })),
  );
  let muted: Readonly<Record<string, number>> = deepFreeze({ ...(opts.muted ?? {}) });
  const ledger: BoardActionEntry[] = [];
  const mutes: MutedTopic[] = [];
  const appendedInteractions: StoredInteractionEvent[] = [];
  const interactions: [string, InteractionKind][] = [];
  const intents: string[][] = [];
  const undos: { text: string; reason: string; run: () => void }[] = [];
  const plains: string[] = [];
  const clock = { t: NOW };
  let seq = 0;

  const goodDb: BoardActionDb = {
    appendBoardAction: async (e) => {
      ledger.push(e);
    },
    upsertMute: async (m) => {
      mutes.push(m);
    },
    appendInteraction: async (e) => {
      appendedInteractions.push(e);
    },
  };
  const failingDb: BoardActionDb = {
    appendBoardAction: () => Promise.reject(new Error('disk full')),
    upsertMute: () => Promise.reject(new Error('disk full')),
  };
  const throwingDb: BoardActionDb = {
    appendBoardAction: () => {
      throw new Error('worker gone');
    },
    upsertMute: () => {
      throw new Error('worker gone');
    },
  };
  const db =
    opts.db === 'failing'
      ? failingDb
      : opts.db === 'throwing'
        ? throwingDb
        : opts.db === undefined
          ? goodDb
          : opts.db;

  const commitWatches = vi.fn((next: readonly WorkspaceWatch[]) => {
    watches = deepFreeze(next);
  });
  const commitMuted = vi.fn((next: Readonly<Record<string, number>>) => {
    muted = deepFreeze(next);
  });

  const deps: BoardActionDeps = {
    getWatches: () => watches,
    getMuted: () => muted,
    commitWatches,
    commitMuted,
    nameOf: (id) => (id === 'hub-slack-1' ? 'Slack mentions' : undefined),
    db,
    engine:
      opts.engine === false
        ? null
        : {
            intent: (ids) => intents.push([...ids]),
            recordInteraction: (id, kind) => interactions.push([id, kind]),
          },
    toast: {
      undo: (text, reason, run) => undos.push({ text, reason, run }),
      plain: (text) => plains.push(text),
    },
    now: () => clock.t,
    ulid: () => `id-${++seq}`,
    scope: 'guest',
  };
  return {
    actions: createBoardActions(deps),
    ledger,
    mutes,
    appendedInteractions,
    interactions,
    intents,
    undos,
    plains,
    clock,
    watches: () => watches,
    muted: () => muted,
    commitWatches,
    commitMuted,
  };
};

const settle = async (): Promise<void> => {
  for (let i = 0; i < 3; i += 1) await Promise.resolve();
};

const byId = (h: Harness, id: string): WorkspaceWatch | undefined =>
  h.watches().find((w) => w.id === id);

describe('createBoardActions (BOARD-05)', () => {
  it('pin: commits, writes the ledger, records hero_up, asks the engine and offers undo', async () => {
    const h = harness();
    h.actions.pin('world');
    await settle();

    expect(byId(h, 'world')?.pinned).toBe(true);
    expect(h.ledger).toEqual([
      {
        id: 'id-1',
        createdAt: new Date(NOW).toISOString(),
        actor: 'user',
        reason: 'Pinned World news',
        widgetId: 'world',
        op: 'pin',
        before: { pinned: false },
        after: { pinned: true },
        scope: 'guest',
      },
    ]);
    expect(h.interactions).toEqual([['world', 'hero_up']]);
    expect(h.intents).toEqual([['world']]);
    expect(h.undos).toHaveLength(1);
    expect(h.undos[0]?.text).toBe('Pinned World news');
    expect(h.undos[0]?.reason.length).toBeGreaterThan(0);
    expect(h.plains).toEqual([]);
  });

  it('undo restores the exact before-state and appends a revert row, with no new undo toast', async () => {
    const h = harness();
    const original = h.watches();
    h.actions.pin('world');
    h.undos[0]?.run();
    await settle();

    expect(h.watches()).toEqual(original);
    expect(Object.hasOwn(byId(h, 'world') ?? {}, 'pinned')).toBe(false);
    expect(h.ledger).toHaveLength(2);
    expect(h.ledger[1]).toMatchObject({
      op: 'revert',
      widgetId: 'world',
      reason: 'Undid: Pinned World news',
      before: { pinned: true },
      after: { pinned: false },
      revertedByEntryId: h.ledger[0]?.id,
      scope: 'guest',
    });
    expect(h.undos).toHaveLength(1);
  });

  it('unpin, togglePin and a no-op pin of an already pinned Watch', async () => {
    const h = harness();
    h.actions.pin('fintech');
    expect(h.ledger).toHaveLength(0);
    expect(h.undos).toHaveLength(0);

    h.actions.togglePin('fintech');
    expect(byId(h, 'fintech')?.pinned).toBe(false);
    h.actions.togglePin('tech');
    expect(byId(h, 'tech')?.pinned).toBe(true);
    h.actions.unpin('tech');
    await settle();
    expect(byId(h, 'tech')?.pinned).toBe(false);
    expect(h.ledger.map((e) => e.op)).toEqual(['unpin', 'pin', 'unpin']);
    expect(h.interactions).toEqual([['tech', 'hero_up']]);
  });

  it('mute24h: 24 h mute in workspace state, muted_topic upsert, dismiss interaction', async () => {
    const h = harness();
    h.actions.mute24h('social');
    await settle();

    expect(h.muted()).toEqual({ social: NOW + MUTE_MS });
    expect(h.mutes).toEqual([
      {
        topic: 'social',
        scope: 'guest',
        createdAt: new Date(NOW).toISOString(),
        expiresAt: new Date(NOW + MUTE_MS).toISOString(),
      },
    ]);
    expect(h.ledger[0]).toMatchObject({
      op: 'mute',
      widgetId: 'social',
      reason: 'Muted Social for 24 hours',
      before: { mutedUntil: null },
      after: { mutedUntil: NOW + MUTE_MS },
    });
    expect(h.interactions).toEqual([['social', 'dismiss']]);
    expect(h.undos[0]?.text).toBe('Muted Social for 24 hours');
    expect(h.commitMuted).toHaveBeenCalledWith(
      { social: NOW + MUTE_MS },
      'Muted Social for 24 hours',
    );
  });

  it('undo of a mute removes only that mute and expires its muted_topic row', async () => {
    const h = harness();
    h.actions.mute24h('social');
    h.clock.t = NOW + 5_000;
    h.actions.mute24h('tech');
    h.clock.t = NOW + 10_000;
    h.undos[0]?.run();
    await settle();

    expect(h.muted()).toEqual({ tech: NOW + 5_000 + MUTE_MS });
    expect(h.mutes.at(-1)).toEqual({
      topic: 'social',
      scope: 'guest',
      createdAt: new Date(NOW + 10_000).toISOString(),
      expiresAt: new Date(NOW + 10_000).toISOString(),
    });
    expect(h.ledger.at(-1)).toMatchObject({ op: 'revert', revertedByEntryId: h.ledger[0]?.id });
  });

  it('unmute: removes the workspace mute and writes an expired mute (never a delete)', async () => {
    const h = harness({ muted: { social: NOW + 21 * HOUR } });
    h.actions.unmute('social');
    await settle();

    expect(h.muted()).toEqual({});
    expect(h.mutes).toEqual([
      {
        topic: 'social',
        scope: 'guest',
        createdAt: new Date(NOW).toISOString(),
        expiresAt: new Date(NOW).toISOString(),
      },
    ]);
    expect(h.ledger[0]).toMatchObject({
      op: 'unmute',
      before: { mutedUntil: NOW + 21 * HOUR },
      after: { mutedUntil: null },
    });
    // D-17: the reason says how long ago it was muted.
    expect(h.undos[0]?.text).toBe('Unmuted Social');
    expect(h.undos[0]?.reason).toBe('Muted 3 h ago · back on your board');
    expect(h.interactions).toEqual([]);

    // Undo puts the original expiry back, in both models.
    h.undos[0]?.run();
    await settle();
    expect(h.muted()).toEqual({ social: NOW + 21 * HOUR });
    expect(h.mutes.at(-1)?.expiresAt).toBe(new Date(NOW + 21 * HOUR).toISOString());
  });

  it('unmute of something not muted does nothing; minute and moment reasons', async () => {
    const h = harness({ muted: { tech: NOW + MUTE_MS - 5 * 60_000, world: NOW + MUTE_MS } });
    h.actions.unmute('social');
    expect(h.undos).toHaveLength(0);
    h.actions.unmute('tech');
    h.actions.unmute('world');
    expect(h.undos.map((u) => u.reason)).toEqual([
      'Muted 5 min ago · back on your board',
      'Muted moments ago · back on your board',
    ]);
  });

  it('snooze sets 4 h and records snooze; unsnooze clears it; undo restores', async () => {
    const h = harness();
    h.actions.snooze('tech');
    await settle();
    expect(byId(h, 'tech')?.snoozedUntil).toBe(NOW + SNOOZE_MS);
    expect(h.interactions).toEqual([['tech', 'snooze']]);
    expect(h.ledger[0]).toMatchObject({
      op: 'snooze',
      before: { snoozedUntil: null },
      after: { snoozedUntil: NOW + SNOOZE_MS },
    });

    h.actions.unsnooze('tech');
    expect(byId(h, 'tech')?.snoozedUntil).toBeNull();
    expect(h.ledger.at(-1)?.op).toBe('unsnooze');
    h.undos.at(-1)?.run();
    expect(byId(h, 'tech')?.snoozedUntil).toBe(NOW + SNOOZE_MS);

    const ledgerSize = h.ledger.length;
    h.actions.unsnooze('world');
    expect(h.ledger).toHaveLength(ledgerSize);
  });

  it('shelve/unshelve and setPrivate toggle their fields with ledger ops', async () => {
    const h = harness();
    h.actions.shelve('culture');
    expect(byId(h, 'culture')?.shelved).toBe(true);
    h.actions.unshelve('culture');
    expect(byId(h, 'culture')?.shelved).toBe(false);
    h.actions.setPrivate('fintech', true);
    expect(byId(h, 'fintech')?.private).toBe(true);
    h.actions.setPrivate('fintech', false);
    expect(byId(h, 'fintech')?.private).toBe(false);
    await settle();
    expect(h.ledger.map((e) => e.op)).toEqual(['shelve', 'unshelve', 'private', 'unprivate']);
    expect(h.undos.map((u) => u.text)).toEqual([
      'Shelved Culture',
      'Unshelved Culture',
      'Marked Fintech & money private',
      'Fintech & money is no longer private',
    ]);
    expect(h.interactions).toEqual([]);
  });

  it('undo after the Watch was removed does nothing', async () => {
    const h = harness();
    h.actions.shelve('culture');
    h.commitWatches(h.watches().filter((w) => w.id !== 'culture'));
    const ledgerSize = h.ledger.length;
    h.undos[0]?.run();
    await settle();
    expect(h.ledger).toHaveLength(ledgerSize);
  });

  it('never mutates its inputs (deep-frozen state)', () => {
    const h = harness({ muted: { world: NOW + HOUR } });
    expect(() => {
      h.actions.pin('world');
      h.actions.mute24h('social');
      h.actions.unmute('world');
      h.actions.snooze('tech');
      h.actions.shelve('culture');
      h.actions.setPrivate('fintech', true);
      for (const u of h.undos) u.run();
    }).not.toThrow();
    expect(h.watches()).toEqual(WATCHES);
    expect(h.muted()).toEqual({ world: NOW + HOUR });
  });

  it('a rejecting store still commits the change and warns once', async () => {
    const h = harness({ db: 'failing' });
    h.actions.pin('world');
    h.actions.mute24h('social');
    await settle();
    expect(byId(h, 'world')?.pinned).toBe(true);
    expect(h.muted()['social']).toBe(NOW + MUTE_MS);
    expect(h.plains).toEqual([OFFLINE_NOTICE]);
    expect(h.undos).toHaveLength(2);
  });

  it('a store that throws synchronously is handled the same way', async () => {
    const h = harness({ db: 'throwing' });
    h.actions.shelve('culture');
    h.actions.mute24h('social');
    await settle();
    expect(byId(h, 'culture')?.shelved).toBe(true);
    expect(h.plains).toEqual([OFFLINE_NOTICE]);
  });

  it('without a store (stub engine) nothing is written and nothing is announced', async () => {
    const h = harness({ db: null, engine: false });
    h.actions.pin('world');
    h.actions.mute24h('social');
    await settle();
    expect(byId(h, 'world')?.pinned).toBe(true);
    expect(h.plains).toEqual([]);
    expect(h.undos).toHaveLength(2);
  });

  it('without an engine, interactions go to the store directly', async () => {
    const h = harness({ engine: false });
    h.actions.snooze('tech');
    await settle();
    expect(h.appendedInteractions).toMatchObject([
      { widgetId: 'tech', kind: 'snooze', atMs: NOW, dwellMs: 0, scope: 'guest' },
    ]);
  });

  it('Hub signals can be muted but refuse Watch-field actions; unknown ids are ignored', async () => {
    const h = harness();
    h.actions.mute24h('hub-slack-1');
    expect(h.muted()['hub-slack-1']).toBe(NOW + MUTE_MS);
    expect(h.undos[0]?.text).toBe('Muted Slack mentions for 24 hours');

    h.actions.pin('hub-slack-1');
    h.actions.snooze('hub-slack-1');
    expect(h.plains).toEqual([HUB_REFUSAL, HUB_REFUSAL]);
    h.actions.shelve('nope');
    expect(h.plains).toHaveLength(2);
    expect(h.commitWatches).not.toHaveBeenCalled();
    await settle();
    expect(h.ledger.map((e) => e.op)).toEqual(['mute']);
  });

  it('clamps ledger reasons to 140 characters', async () => {
    const long = 'L'.repeat(200);
    const h = harness({
      watches: [{ id: 'custom-1', name: long, kind: 'x', source: 'Custom', mode: 'Board only' }],
    });
    h.actions.pin('custom-1');
    await settle();
    expect(h.ledger[0]?.reason).toHaveLength(140);
    expect(h.ledger[0]?.reason.endsWith('…')).toBe(true);
  });

  it('revert restores a stored row field and appends a revert row pointing at it (05-26)', async () => {
    const h = harness();
    h.actions.pin('world');
    await settle();
    const pinRow = h.ledger[0];
    if (pinRow === undefined) throw new Error('no pin row');
    expect(byId(h, 'world')?.pinned).toBe(true);

    expect(h.actions.revert(pinRow)).toBe(true);
    await settle();
    expect(byId(h, 'world')?.pinned).toBe(false);
    expect(h.ledger[1]).toMatchObject({
      op: 'revert',
      widgetId: 'world',
      reason: 'Undid: Pinned World news',
      revertedByEntryId: pinRow.id,
      before: { pinned: true },
      after: { pinned: false },
    });
  });

  it('revert of a row already reversed by hand only writes the ledger', async () => {
    const h = harness();
    h.actions.shelve('tech');
    h.actions.unshelve('tech');
    await settle();
    const shelveRow = h.ledger[0];
    if (shelveRow === undefined) throw new Error('no shelve row');
    const commits = h.commitWatches.mock.calls.length;
    expect(h.actions.revert(shelveRow)).toBe(true);
    await settle();
    expect(h.commitWatches.mock.calls.length).toBe(commits);
    expect(h.ledger.at(-1)?.op).toBe('revert');
  });

  it('revert restores a mute and refuses rows it cannot invert', async () => {
    const h = harness();
    h.actions.mute24h('world');
    await settle();
    const muteRow = h.ledger[0];
    if (muteRow === undefined) throw new Error('no mute row');
    expect(h.actions.revert(muteRow)).toBe(true);
    await settle();
    expect(h.muted()['world']).toBeUndefined();
    expect(h.ledger[1]).toMatchObject({ op: 'revert', revertedByEntryId: muteRow.id });
    expect(h.mutes.at(-1)?.expiresAt).toBe(new Date(NOW).toISOString());

    const base = { ...muteRow, id: 'x', widgetId: 'world' };
    expect(h.actions.revert({ ...base, op: 'reflow' })).toBe(false);
    expect(h.actions.revert({ ...base, op: 'mute', before: { mutedUntil: 'soon' } })).toBe(false);
    expect(h.actions.revert({ ...base, op: 'pin', before: { pinned: 'yes' } })).toBe(false);
    expect(h.actions.revert({ ...base, op: 'pin', before: null })).toBe(false);
    expect(
      h.actions.revert({ ...base, op: 'snooze', before: { snoozedUntil: null }, widgetId: 'gone' }),
    ).toBe(false);
    expect(h.actions.revert({ ...base, op: 'mute', before: null })).toBe(false);
  });

  it('revert of a snooze puts the stored snooze value back', async () => {
    const h = harness();
    h.actions.snooze('culture');
    await settle();
    const row = h.ledger[0];
    if (row === undefined) throw new Error('no snooze row');
    expect(h.actions.revert(row)).toBe(true);
    expect(byId(h, 'culture')?.snoozedUntil).toBeNull();
  });
});
