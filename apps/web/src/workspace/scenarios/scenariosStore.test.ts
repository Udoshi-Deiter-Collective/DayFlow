import { describe, expect, it } from 'vitest';
import type { RankedWatchEntry } from '../state/boardStore';
import { DEFAULT_SATELLITES } from '../state/satellitesStore';
import {
  activeScenarioSatellites,
  boardKeyFor,
  defaultScenariosState,
  filterEntriesByScenario,
  normalizeScenariosState,
  scenarioWatchIds,
} from './scenariosStore';

const entry = (id: string): RankedWatchEntry =>
  ({ watch: { id, name: id, kind: 'k', source: 's', mode: 'Daily brief' } }) as RankedWatchEntry;

describe('scenariosStore (Wave 6 — df_alpha_scenarios_v1 parity)', () => {
  it('normalizes legacy single-string active scenarios and multi-select arrays identically to Alpha', () => {
    expect(normalizeScenariosState({ active: 'work' }).active).toEqual(['work']);
    expect(normalizeScenariosState({ active: ['personal', 'work'] }).active).toEqual([
      'personal',
      'work',
    ]);
    expect(normalizeScenariosState({ active: ['personal', 'work', 'school'] }).active).toEqual([
      'all',
    ]);
    expect(normalizeScenariosState(null).active).toEqual(['all']);
  });

  it('rejects non-HTTPS custom portals and resolves scenario satellites cleanly', () => {
    const state = normalizeScenariosState({
      active: ['school'],
      customServices: [
        { name: 'Unsafe', url: 'http://example.com', scenarioHint: 'school' },
        { name: 'Campus', url: 'https://portal.university.edu/home', scenarioHint: 'school' },
      ],
      scenarios: {
        ...defaultScenariosState().scenarios,
        school: {
          orbits: ['area-45', 'tech'],
          services: ['school:canvas', 'custom:portal.university.edu/home'],
        },
      },
    });
    expect(state.customServices).toHaveLength(1);
    const sats = activeScenarioSatellites(state, DEFAULT_SATELLITES);
    expect(sats.map((s) => s.name)).toEqual(['Canvas', 'Campus']);
  });

  it('resolves the active scenario to its Watch ids and a stable board key', () => {
    const base = defaultScenariosState();
    expect(scenarioWatchIds(base)).toBeNull();
    expect(boardKeyFor(base.active)).toBe('all');
    const work = { ...base, active: ['work' as const] };
    expect([...(scenarioWatchIds(work) ?? [])]).toEqual(base.scenarios.work.orbits);
    const both = { ...base, active: ['work' as const, 'school' as const] };
    expect(boardKeyFor(both.active)).toBe('school+work');
    expect(scenarioWatchIds(both)?.has('4')).toBe(true);
  });

  it('never falls back to every entry when a scenario holds none of them (Pattern 4)', () => {
    const base = defaultScenariosState();
    const empty = {
      ...base,
      active: ['school' as const],
      scenarios: { ...base.scenarios, school: { orbits: [], services: [] } },
    };
    const entries = [entry('local'), entry('world')];
    expect(filterEntriesByScenario(empty, entries)).toEqual([]);
  });

  it('is order-preserving and idempotent, and keeps Hub signals on every board', () => {
    const work = { ...defaultScenariosState(), active: ['work' as const] };
    const entries = [entry('culture'), entry('tech'), entry('hub-pr-reviews'), entry('local')];
    const once = filterEntriesByScenario(work, entries);
    expect(once.map((e) => e.watch.id)).toEqual(['tech', 'hub-pr-reviews', 'local']);
    expect(filterEntriesByScenario(work, once)).toEqual(once);
  });
});
