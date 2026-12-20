import type { WorkspaceWatch } from '../state/boardStore';
import type { CatalogArea } from './catalogData';

const EXISTING_DESK_IDS: Readonly<Record<number, string>> = {
  1: 'world',
  2: 'local',
  3: 'weather',
  4: 'tech',
  8: 'social',
  14: 'fintech',
};

/**
 * Matches Alpha `catalog.js` `idFor(area)` byte-for-byte.
 */
export function catalogWatchId(area: CatalogArea): string {
  return EXISTING_DESK_IDS[area.id] ?? `area-${area.id}`;
}

export function catalogKindForArea(area: CatalogArea): string {
  if (area.group === 'Money') return 'Fintech';
  if (area.group === 'Entertainment') return 'Music';
  if (area.id === 10) return 'Creators';
  if (area.group === 'News & information') return 'World news';
  return 'Tech & work';
}

export function catalogAreaToWatch(area: CatalogArea): WorkspaceWatch {
  return {
    id: catalogWatchId(area),
    name: area.name,
    kind: catalogKindForArea(area),
    source: 'DayFlow',
    mode: 'Daily brief',
    skip: '',
    desk: 'catalog',
    original: true,
  };
}
