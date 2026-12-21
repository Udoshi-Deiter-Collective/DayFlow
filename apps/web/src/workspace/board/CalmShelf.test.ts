import { describe, expect, it } from 'vitest';
import type { ShelfReason } from '../state/boardCandidates';
import type { RankedWatchEntry, WorkspaceWatch } from '../state/boardModel';
import { restoreFor, shelfReasonText, untilText } from './CalmShelf';

const NOW = Date.UTC(2026, 11, 20, 12, 0, 0);
const HOUR = 3_600_000;

const entry = (
  id: string,
  shelfReason?: ShelfReason,
  watch: Partial<WorkspaceWatch> = {},
): RankedWatchEntry => ({
  watch: {
    id,
    name: `Watch ${id}`,
    kind: 'topic',
    source: 'test',
    mode: 'Daily brief',
    ...watch,
  },
  rankItem: {
    id,
    rank: 0,
    tier: 'shelved',
    salienceScore: 0,
    isHero: false,
    whySummary: '',
    pinned: false,
    snoozedUntil: null,
    shelved: true,
  },
  stories: [],
  leadStory: null,
  filteredCount: 0,
  ...(shelfReason !== undefined ? { shelfReason } : {}),
});

describe('calm shelf reason text (BOARD-06)', () => {
  it('names the mute expiry', () => {
    const text = shelfReasonText(entry('a', 'muted'), NOW + 2 * HOUR, NOW);
    expect(text.startsWith('Muted until ')).toBe(true);
  });

  it('reads plain "Muted" when the expiry is unknown or past', () => {
    expect(shelfReasonText(entry('a', 'muted'), undefined, NOW)).toBe('Muted');
    expect(shelfReasonText(entry('a', 'muted'), NOW - 1, NOW)).toBe('Muted');
  });

  it('names the snooze end', () => {
    const e = entry('a', 'snoozed', { snoozedUntil: NOW + 4 * HOUR });
    expect(shelfReasonText(e, undefined, NOW).startsWith('Snoozed until ')).toBe(true);
    expect(shelfReasonText(entry('a', 'snoozed'), undefined, NOW)).toBe('Snoozed');
  });

  it('words the other reasons', () => {
    expect(shelfReasonText(entry('a', 'paused'), undefined, NOW)).toBe('Paused');
    expect(shelfReasonText(entry('a', 'shelved'), undefined, NOW)).toBe('Shelved by you');
    expect(shelfReasonText(entry('a', 'essential-only'), undefined, NOW)).toBe('Essential only');
    expect(shelfReasonText(entry('a', 'engine'), undefined, NOW)).toBe('Shelved by the board');
    expect(shelfReasonText(entry('a'), undefined, NOW)).toBe('Shelved by the board');
  });

  it('adds the weekday only when the time is on another day', () => {
    expect(untilText(NOW, NOW)).not.toMatch(/^[A-Za-z]/);
    expect(untilText(NOW + 30 * HOUR, NOW)).toMatch(/^\S+ /);
  });
});

describe('calm shelf restore (one step back, T-05-20-01)', () => {
  it('maps each reason to its inverse registry action', () => {
    expect(restoreFor(entry('a', 'muted'))?.action).toBe('topic:unmute');
    expect(restoreFor(entry('a', 'snoozed'))?.action).toBe('widget:unsnooze');
    expect(restoreFor(entry('a', 'shelved'))?.action).toBe('widget:unshelve');
    expect(restoreFor(entry('a', 'paused'))?.action).toBe('widget:resume');
    expect(restoreFor(entry('a', 'essential-only'))?.action).toBe('tune:essential-toggle');
    expect(restoreFor(entry('a', 'engine'))?.action).toBe('widget:pin');
  });

  it('keeps the visible text inside the accessible name (WCAG 2.5.3)', () => {
    const reasons: readonly ShelfReason[] = [
      'muted',
      'snoozed',
      'shelved',
      'paused',
      'essential-only',
      'engine',
    ];
    for (const reason of reasons) {
      const way = restoreFor(entry('culture', reason));
      expect(way).not.toBeNull();
      expect(way?.label.startsWith(way?.text ?? '?')).toBe(true);
      expect(way?.label).toContain('Watch culture');
    }
  });

  it('offers nothing to pin for an engine-shelved Hub signal (Hub ids refuse pin)', () => {
    expect(restoreFor(entry('hub-calendar', 'engine'))).toBeNull();
    expect(restoreFor(entry('hub-calendar', 'muted'))?.action).toBe('topic:unmute');
  });
});
