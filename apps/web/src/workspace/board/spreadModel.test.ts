import type { BoardActionEntry, BoardActionOp } from '@dayflow/store';
import type { SalienceDecomposition } from '@dayflow/ui';
import { describe, expect, it } from 'vitest';
import type { DeskCardData, WeatherDayCardData } from './cardBinding';
import {
  HISTORY_LIMIT,
  historyFor,
  holdStateFor,
  provenanceFor,
  safeStoryUrl,
  spreadFormsFor,
  termShares,
  whyKindFor,
  withPublisherNames,
} from './spreadModel';

let seq = 0;
const row = (
  widgetId: string,
  op: BoardActionOp,
  createdAt: string,
  extra: Partial<BoardActionEntry> = {},
): BoardActionEntry => {
  seq += 1;
  return {
    id: `e${String(seq).padStart(3, '0')}`,
    createdAt,
    actor: 'user',
    reason: `${op} ${widgetId}`,
    widgetId,
    op,
    before: null,
    after: null,
    scope: 'guest',
    ...extra,
  };
};

describe('historyFor', () => {
  it("keeps only the widget's rows, newest first, in plain words", () => {
    const entries = [
      row('world', 'pin', '2026-06-15T10:00:00.000Z'),
      row('culture', 'shelve', '2026-06-15T10:30:00.000Z'),
      row('world', 'mute', '2026-06-15T11:00:00.000Z'),
      row('world', 'snooze', '2026-06-15T11:10:00.000Z'),
      row('world', 'shelve', '2026-06-15T11:20:00.000Z'),
      row('world', 'unshelve', '2026-06-15T11:30:00.000Z'),
    ];
    const out = historyFor(entries, 'world');
    expect(out.map((r) => r.label)).toEqual([
      'Restored',
      'Shelved',
      'Snoozed',
      'Muted for 24 hours',
      'Pinned',
    ]);
    const times = out.map((r) => r.atMs ?? 0);
    expect(times).toEqual([...times].sort((a, b) => b - a));
    expect(out.every((r) => r.id.startsWith('e'))).toBe(true);
  });

  it('labels a revert "Undone" and marks the row it undid', () => {
    const pin = row('world', 'pin', '2026-06-15T10:00:00.000Z');
    const undo = row('world', 'revert', '2026-06-15T10:00:10.000Z', {
      reason: 'Undid: Pinned World news',
    });
    const linked: BoardActionEntry = { ...pin, revertedByEntryId: undo.id };
    const out = historyFor([linked, undo], 'world');
    expect(out[0]).toMatchObject({ label: 'Undone', detail: 'Undid: Pinned World news' });
    expect(out[1]).toMatchObject({ label: 'Pinned', undone: true });
  });

  it('also marks a row undone when only the revert row knows it', () => {
    const pin = row('world', 'pin', '2026-06-15T10:00:00.000Z');
    const undo = row('world', 'revert', '2026-06-15T10:00:10.000Z', {
      revertedByEntryId: pin.id,
    });
    const out = historyFor([pin, undo], 'world');
    expect(out.find((r) => r.id === pin.id)?.undone).toBe(true);
    expect(out.find((r) => r.id === undo.id)?.undone).toBe(false);
  });

  it('says a system reflow is the board moving it, with the reason', () => {
    const reflow = row('world', 'reflow', '2026-06-15T10:00:00.000Z', {
      actor: 'system',
      reason: 'Busier than usual',
    });
    expect(historyFor([reflow], 'world')).toEqual([
      expect.objectContaining({
        label: 'Moved by the board',
        detail: 'Busier than usual',
        actor: 'system',
      }),
    ]);
  });

  it('caps the list at the history limit and ignores malformed timestamps last', () => {
    const many = Array.from({ length: HISTORY_LIMIT + 4 }, (_, i) =>
      row('world', 'pin', `2026-06-15T10:${String(i).padStart(2, '0')}:00.000Z`),
    );
    const bad = row('world', 'unpin', 'not a date');
    const out = historyFor([bad, ...many], 'world');
    expect(out).toHaveLength(HISTORY_LIMIT);
    expect(out.some((r) => r.id === bad.id)).toBe(false);
    expect(historyFor([bad], 'world')[0]?.atMs).toBeNull();
    expect(historyFor([], 'world')).toEqual([]);
  });

  it('labels every ledger op', () => {
    const ops: BoardActionOp[] = [
      'unpin',
      'unmute',
      'unsnooze',
      'private',
      'unprivate',
      'keep-still',
      'release-still',
      'restore-layout',
    ];
    const out = historyFor(
      ops.map((op, i) => row('w', op, `2026-06-15T10:0${i}:00.000Z`)),
      'w',
    );
    expect(out.map((r) => r.label).reverse()).toEqual([
      'Unpinned',
      'Unmuted',
      'Woken',
      'Marked private',
      'Unmarked private',
      'Layout held still',
      'Layout released',
      'Layout restored',
    ]);
  });
});

describe('provenanceFor', () => {
  it('says device-direct for Weather & day and the NASA desk', () => {
    expect(provenanceFor('weather')).toMatch(/^From Open-Meteo/);
    expect(provenanceFor('weather')).toContain('on-device sun and moon times');
    expect(provenanceFor('weather')).toMatch(/fetched by your device$/);
    expect(provenanceFor('4')).toBe("From NASA's public feed, fetched by your device");
  });

  it('never labels a server desk as device-direct (D-31)', () => {
    for (const id of ['local', 'world', 'culture', 'fintech', 'social', 'tech']) {
      expect(provenanceFor(id)).toBe('Stories gathered by the DayFlow server from public feeds');
      expect(provenanceFor(id)).not.toContain('your device');
    }
  });

  it('labels custom Watches as samples, live desks and Hub signals as via the server', () => {
    expect(provenanceFor('0')).toBe('Stories gathered by the DayFlow server from public feeds');
    expect(provenanceFor('custom-1')).toBe('Sample watch: no source yet');
    expect(provenanceFor('hub-pr-reviews')).toContain('via the DayFlow server');
  });
});

describe('holdStateFor', () => {
  const snap = { reason: 'tick' as const, pendingReflow: false, movedIds: [] as string[] };

  it('Keep-still wins over everything', () => {
    expect(
      holdStateFor({ ...snap, reason: 'focus-lock', pendingReflow: true }, 'world', true),
    ).toBe('still');
  });

  it('focus-lock when the snapshot was held by the focus lock', () => {
    expect(holdStateFor({ ...snap, reason: 'focus-lock' }, 'world', false)).toBe('focus-lock');
  });

  it('held when a reflow is pending and this id did not move', () => {
    expect(holdStateFor({ ...snap, pendingReflow: true }, 'world', false)).toBe('held');
    expect(
      holdStateFor({ ...snap, pendingReflow: true, movedIds: ['world'] }, 'world', false),
    ).toBe('none');
  });

  it('none otherwise, including the stub snapshot with no live fields', () => {
    expect(holdStateFor(snap, 'world', false)).toBe('none');
    expect(holdStateFor({}, 'world', false)).toBe('none');
  });
});

describe('spread forms', () => {
  const desk: DeskCardData = {
    kind: 'desk',
    desk: 'space',
    label: 'Space & science',
    nowMs: 1_781_524_800_000,
    hourly: [
      {
        desk: 'space',
        hour: Math.floor(1_781_524_800_000 / 3_600_000),
        n: 3,
        lastIngestedAt: 1_781_524_800_000,
      },
    ],
    publishers: [
      { publisher: '01JXSOURCEULID', n: 2 },
      { publisher: '01JXOTHERULID', n: 1 },
    ],
    windowHours: 3,
    historyDays: 1,
  };

  it('shows the NASA desk publisher as NASA, merged, and leaves other desks alone', () => {
    const named = withPublisherNames(desk);
    expect(named.kind === 'desk' ? named.publishers : []).toEqual([{ publisher: 'NASA', n: 3 }]);
    const world = { ...desk, desk: 'world' };
    expect(withPublisherNames(world)).toBe(world);
  });

  it('a desk spread leads with the stat tile and sparkline, then the spread forms', () => {
    const forms = spreadFormsFor(desk).map((f) => f.form);
    expect(forms.slice(0, 2)).toEqual(['stat-tile', 'sparkline']);
    expect(forms).toContain('heat-grid');
    expect(forms).toContain('flow');
  });

  it('Weather & day renders the arc-meter, horizon strip and status list', () => {
    const now = 1_781_524_800_000;
    const weather: WeatherDayCardData = {
      kind: 'weather-day',
      nowMs: now,
      sunriseMs: now - 6 * 3_600_000,
      sunsetMs: now + 8 * 3_600_000,
      moonPhaseFraction: 0.5,
      holidays: [],
      conditions: 'Clear',
      temperatureC: 18,
    };
    expect(spreadFormsFor(weather).map((f) => f.form)).toEqual([
      'arc-meter',
      'horizon-strip',
      'status-list',
    ]);
  });

  it('a sample spread is its labelled status list only', () => {
    const forms = spreadFormsFor({ kind: 'sample', label: 'Solana', note: 'Sample' });
    expect(forms).toHaveLength(1);
    expect(forms[0]?.form).toBe('status-list');
  });
});

describe('termShares', () => {
  const decomposition: SalienceDecomposition = {
    widgetId: 'world',
    score: 0.5,
    tier: 'primary',
    firedRecipes: [],
    decomposition: [
      { term: 'D', weight: 1, value: 0.3, contribution: 0.3 },
      { term: 'N', weight: 1, value: 0.1, contribution: 0.1 },
      { term: 'Q', weight: 1, value: 0.1, contribution: -0.1 },
      { term: 'H', weight: 1, value: 0, contribution: 0 },
    ],
  };

  it('gives each named term its share of the total absolute contribution', () => {
    expect(termShares(decomposition, ['Surprise', 'New', 'Quiet for a while'])).toEqual([
      { label: 'Surprise', share: 60 },
      { label: 'New', share: 20 },
      { label: 'Quiet for a while', share: 20 },
    ]);
  });

  it('drops labels it cannot place and survives an all-zero decomposition', () => {
    expect(termShares(decomposition, ['Not a term'])).toEqual([]);
    const flat = {
      ...decomposition,
      decomposition: [{ term: 'D' as const, weight: 1, value: 0, contribution: 0 }],
    };
    expect(termShares(flat, ['Surprise'])).toEqual([{ label: 'Surprise', share: 0 }]);
  });
});

describe('whyKindFor and safeStoryUrl', () => {
  it('maps bindings to the Why kind', () => {
    expect(whyKindFor('weather')).toBe('weather-day');
    expect(whyKindFor('world')).toBe('desk');
    expect(whyKindFor('4')).toBe('desk');
    expect(whyKindFor('0')).toBe('desk');
    expect(whyKindFor('custom-9')).toBe('sample');
  });

  it('only lets https story links through (T-05-21-01)', () => {
    expect(safeStoryUrl('https://example.org/a')).toBe('https://example.org/a');
    expect(safeStoryUrl('http://example.org/a')).toBeNull();
    expect(safeStoryUrl('javascript:alert(1)')).toBeNull();
    expect(safeStoryUrl('not a url')).toBeNull();
    expect(safeStoryUrl(undefined)).toBeNull();
  });
});
