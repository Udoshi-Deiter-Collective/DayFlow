import { describe, expect, it } from 'vitest';
import { defaultGlanceStore } from './glanceStore';
import {
  buildCloudMemoryPayload,
  MAX_CLOUD_SYNC_BYTES,
  mergeCloudMemoryIntoStore,
} from './glanceSync';

describe('glanceSync — tombstone per-record merge & 128 KB ceiling guard', () => {
  it('merges concurrent edits across two devices without losing either and honors delete tombstones', () => {
    const now = 1_750_000_000_000;
    const deviceA = {
      ...defaultGlanceStore(),
      tasks: [
        {
          id: 't-keep-a',
          text: 'Device A task',
          priority: 'normal' as const,
          done: false,
          createdAt: now - 5000,
          updatedAt: now - 1000,
        },
      ],
      facts: [
        {
          id: 'f-shared',
          category: 'VIP' as const,
          text: 'Old VIP note',
          createdAt: now - 9000,
          updatedAt: now - 8000,
        },
      ],
      // Device A deleted t-deleted at now - 500
      tombstones: { 't-deleted': now - 500 },
    };

    const deviceBRemote = {
      v: 4,
      tasks: [
        // Offline Device B still had t-deleted from earlier — MUST NOT resurrect!
        {
          id: 't-deleted',
          text: 'Should stay deleted',
          priority: 'normal',
          done: false,
          createdAt: now - 6000,
          updatedAt: now - 4000,
        },
        {
          id: 't-keep-b',
          text: 'Device B task',
          priority: 'high',
          done: false,
          createdAt: now - 2000,
          updatedAt: now - 1500,
        },
      ],
      facts: [
        {
          id: 'f-shared',
          category: 'VIP',
          text: 'Newer VIP note from B',
          createdAt: now - 9000,
          updatedAt: now - 200,
        },
      ],
      tombstones: {},
    };

    const merged = mergeCloudMemoryIntoStore(deviceA, deviceBRemote, now);
    expect(merged.tasks.map((t) => t.id).sort()).toEqual(['t-keep-a', 't-keep-b']);
    expect(merged.tasks.some((t) => t.id === 't-deleted')).toBe(false);
    expect(merged.facts.find((f) => f.id === 'f-shared')?.text).toBe('Newer VIP note from B');
    expect(merged.tombstones['t-deleted']).toBe(now - 500);
  });

  it('excludes threads, timers, and pending proposals from cloud payload and fails safely if size exceeds ceiling', () => {
    const store = {
      ...defaultGlanceStore(),
      timers: [{ id: 'tm1', label: 'Tea', durationSec: 300, endsAt: 99999, createdAt: 1 }],
    };
    const built = buildCloudMemoryPayload(store);
    expect(built.ok).toBe(true);
    if (built.ok) {
      const json = JSON.stringify(built.payload);
      expect(json).not.toContain('"threads"');
      expect(json).not.toContain('"timers"');
      expect(json).not.toContain('"externalProposals"');
      expect(built.bytes).toBeLessThan(MAX_CLOUD_SYNC_BYTES);
    }

    // Oversized payload fails cleanly instead of silently dropping facts/notes
    const huge = {
      ...defaultGlanceStore(),
      notes: Array.from({ length: 60 }, (_, i) => ({
        id: `n-${i}`,
        text: 'z'.repeat(2500),
        createdAt: i,
      })),
    };
    const oversized = buildCloudMemoryPayload(huge);
    expect(oversized.ok).toBe(false);
  });
});
