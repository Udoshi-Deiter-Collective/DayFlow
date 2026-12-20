import { describe, expect, it } from 'vitest';
import { DEFAULT_SATELLITES } from '../state/satellitesStore';
import {
  activeScenarioSatellites,
  defaultScenariosState,
  normalizeScenariosState,
} from './scenariosStore';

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
});
