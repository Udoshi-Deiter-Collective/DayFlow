import {
  createContext,
  type JSX,
  type ReactNode,
  useCallback,
  useContext,
  useMemo,
  useState,
  useSyncExternalStore,
} from 'react';
import { isHubSignalId } from '../board/watchBindings';
import { getStorageAccountId, nullAccountId, subscribeStorageAccount } from '../state/boardModel';
import type { RankedWatchEntry } from '../state/boardStore';
import {
  DEFAULT_SATELLITES,
  type SatelliteLink,
  type SatellitePlaneName,
} from '../state/satellitesStore';
import { STORAGE_KEYS, workspaceStorage } from '../state/storage';

export type EditableScenarioId = 'personal' | 'work' | 'school';
export type ScenarioId = EditableScenarioId | 'all';

export interface ScenarioDescriptor {
  readonly id: ScenarioId;
  readonly label: string;
  readonly description: string;
}

export interface ScenarioServiceDef {
  readonly id: string;
  readonly name: string;
  readonly url: string;
  readonly scenario: EditableScenarioId;
  readonly group: string;
  readonly plane: SatellitePlaneName;
}

export interface CustomScenarioService {
  readonly id: string;
  readonly name: string;
  readonly url: string;
  readonly scenarioHint: EditableScenarioId;
  readonly category: string;
}

export interface ScenarioBucket {
  readonly orbits: readonly string[];
  readonly services: readonly string[];
}

export interface ScenariosPersistedState {
  readonly version: 1;
  readonly active: readonly ScenarioId[];
  readonly dismissedOrbits: readonly string[];
  readonly scenarios: Readonly<Record<EditableScenarioId, ScenarioBucket>>;
  readonly customServices: readonly CustomScenarioService[];
}

export const SCENARIOS: readonly ScenarioDescriptor[] = [
  {
    id: 'personal',
    label: 'Personal',
    description: 'Lifestyle, local updates, personal interests, and bills & finance.',
  },
  {
    id: 'work',
    label: 'Work',
    description: 'Payroll, work email & calendar, collaboration, and career tools.',
  },
  {
    id: 'school',
    label: 'School',
    description: 'Campus & LMS portals, research databases, and area-of-study tools.',
  },
  {
    id: 'all',
    label: 'ALL',
    description: 'Every orbit and service from Personal, Work, and School in one view.',
  },
];

export const EDITABLE_SCENARIO_IDS: readonly EditableScenarioId[] = ['personal', 'work', 'school'];
const PER_SCENARIO_SERVICE_LIMIT = 16;

export const EXTRA_SCENARIO_SERVICES: readonly ScenarioServiceDef[] = [
  {
    id: 'work:adp',
    name: 'ADP',
    url: 'https://my.adp.com/',
    scenario: 'work',
    group: 'Payroll, HR & benefits',
    plane: 'Work & tools',
  },
  {
    id: 'work:workday',
    name: 'Workday',
    url: 'https://www.workday.com/',
    scenario: 'work',
    group: 'Payroll, HR & benefits',
    plane: 'Work & tools',
  },
  {
    id: 'work:gusto',
    name: 'Gusto',
    url: 'https://app.gusto.com/',
    scenario: 'work',
    group: 'Payroll, HR & benefits',
    plane: 'Work & tools',
  },
  {
    id: 'work:rippling',
    name: 'Rippling',
    url: 'https://app.rippling.com/',
    scenario: 'work',
    group: 'Payroll, HR & benefits',
    plane: 'Work & tools',
  },
  {
    id: 'work:gmail',
    name: 'Gmail',
    url: 'https://mail.google.com/',
    scenario: 'work',
    group: 'Email & calendar',
    plane: 'Work & tools',
  },
  {
    id: 'work:outlook',
    name: 'Outlook',
    url: 'https://outlook.office.com/',
    scenario: 'work',
    group: 'Email & calendar',
    plane: 'Work & tools',
  },
  {
    id: 'work:gcal',
    name: 'Calendar',
    url: 'https://calendar.google.com/',
    scenario: 'work',
    group: 'Email & calendar',
    plane: 'Work & tools',
  },
  {
    id: 'work:slack',
    name: 'Slack',
    url: 'https://app.slack.com/',
    scenario: 'work',
    group: 'Collaboration & dev',
    plane: 'Work & tools',
  },
  {
    id: 'work:teams',
    name: 'Teams',
    url: 'https://teams.microsoft.com/',
    scenario: 'work',
    group: 'Collaboration & dev',
    plane: 'Work & tools',
  },
  {
    id: 'work:notion',
    name: 'Notion',
    url: 'https://www.notion.so/',
    scenario: 'work',
    group: 'Collaboration & dev',
    plane: 'Work & tools',
  },
  {
    id: 'work:linear',
    name: 'Linear',
    url: 'https://linear.app/',
    scenario: 'work',
    group: 'Collaboration & dev',
    plane: 'Work & tools',
  },
  {
    id: 'work:github',
    name: 'GitHub',
    url: 'https://github.com/',
    scenario: 'work',
    group: 'Collaboration & dev',
    plane: 'Work & tools',
  },
  {
    id: 'school:canvas',
    name: 'Canvas',
    url: 'https://www.instructure.com/canvas',
    scenario: 'school',
    group: 'LMS & campus portals',
    plane: 'Work & tools',
  },
  {
    id: 'school:scholar',
    name: 'Google Scholar',
    url: 'https://scholar.google.com/',
    scenario: 'school',
    group: 'Research & area of study',
    plane: 'Feeds',
  },
  {
    id: 'school:gdocs',
    name: 'Google Docs',
    url: 'https://docs.google.com/',
    scenario: 'school',
    group: 'Study & reference',
    plane: 'Work & tools',
  },
  {
    id: 'school:wikipedia',
    name: 'Wikipedia',
    url: 'https://www.wikipedia.org/',
    scenario: 'school',
    group: 'Study & reference',
    plane: 'Feeds',
  },
  {
    id: 'school:khan',
    name: 'Khan Academy',
    url: 'https://www.khanacademy.org/',
    scenario: 'school',
    group: 'Study & reference',
    plane: 'Feeds',
  },
];

const EXTRA_BY_ID = new Map(EXTRA_SCENARIO_SERVICES.map((s) => [s.id, s]));
const PRESET_BY_NAME = new Map(DEFAULT_SATELLITES.map((s) => [s.name, s]));

export function defaultScenariosState(): ScenariosPersistedState {
  return {
    version: 1,
    active: ['all'],
    dismissedOrbits: [],
    scenarios: {
      personal: {
        orbits: ['local', 'weather', 'culture', 'fintech', 'social', '0', '3', '4'],
        services: [
          'preset:X',
          'preset:Instagram',
          'preset:Facebook',
          'preset:YouTube',
          'preset:Venmo',
          'preset:Chase',
          'preset:PayPal',
          'preset:Coinbase',
          'preset:Feedly',
          'preset:Reddit',
          'preset:Substack',
        ],
      },
      work: {
        orbits: ['area-46', 'tech', 'world', 'fintech', 'weather', 'local', '1', '2'],
        services: [
          'preset:LinkedIn',
          'work:gmail',
          'work:gcal',
          'work:slack',
          'work:workday',
          'work:adp',
          'work:github',
        ],
      },
      school: {
        orbits: ['area-45', 'tech', 'world', 'weather', 'local', '4'],
        services: [
          'school:canvas',
          'school:scholar',
          'school:gdocs',
          'school:wikipedia',
          'school:khan',
        ],
      },
    },
    customServices: [],
  };
}

function normalizeActive(raw: unknown): readonly ScenarioId[] {
  if (raw === 'all' || raw == null) return ['all'];
  if (typeof raw === 'string') {
    return EDITABLE_SCENARIO_IDS.includes(raw as EditableScenarioId)
      ? [raw as EditableScenarioId]
      : ['all'];
  }
  if (Array.isArray(raw)) {
    if (raw.includes('all')) return ['all'];
    const picked = EDITABLE_SCENARIO_IDS.filter((id) => raw.includes(id));
    if (picked.length === 0 || picked.length === EDITABLE_SCENARIO_IDS.length) return ['all'];
    return picked;
  }
  return ['all'];
}

function normalizeCustomService(raw: unknown): CustomScenarioService | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const name = typeof obj['name'] === 'string' ? obj['name'].trim().slice(0, 24) : '';
  const rawUrl = typeof obj['url'] === 'string' ? obj['url'].trim() : '';
  if (!name || !rawUrl) return null;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null;
    const hint = EDITABLE_SCENARIO_IDS.includes(obj['scenarioHint'] as EditableScenarioId)
      ? (obj['scenarioHint'] as EditableScenarioId)
      : 'personal';
    const hostKey = `${parsed.hostname.toLowerCase().replace(/^www\./, '')}${parsed.pathname.replace(/\/+$/, '')}`;
    const id =
      typeof obj['id'] === 'string' && obj['id'].startsWith('custom:')
        ? obj['id']
        : `custom:${hostKey}`;
    return {
      id,
      name,
      url: parsed.href,
      scenarioHint: hint,
      category:
        hint === 'work' ? 'Work & productivity' : hint === 'school' ? 'Education' : 'Custom',
    };
  } catch {
    return null;
  }
}

export function normalizeScenariosState(raw: unknown): ScenariosPersistedState {
  const base = defaultScenariosState();
  if (!raw || typeof raw !== 'object') return base;
  const obj = raw as Record<string, unknown>;
  const active = normalizeActive(obj['active']);
  const customServices = Array.isArray(obj['customServices'])
    ? obj['customServices']
        .map(normalizeCustomService)
        .filter((s): s is CustomScenarioService => s !== null)
    : [];
  const rawScenarios =
    obj['scenarios'] && typeof obj['scenarios'] === 'object'
      ? (obj['scenarios'] as Record<string, unknown>)
      : {};
  const scenarios = {} as Record<EditableScenarioId, ScenarioBucket>;
  for (const sid of EDITABLE_SCENARIO_IDS) {
    const src =
      rawScenarios[sid] && typeof rawScenarios[sid] === 'object'
        ? (rawScenarios[sid] as Record<string, unknown>)
        : null;
    const orbits = Array.isArray(src?.['orbits'])
      ? Array.from(
          new Set(
            src['orbits'].filter(
              (id): id is string => typeof id === 'string' && id.trim().length > 0,
            ),
          ),
        )
      : [...base.scenarios[sid].orbits];
    const services = Array.isArray(src?.['services'])
      ? Array.from(
          new Set(
            src['services'].filter(
              (id): id is string => typeof id === 'string' && id.trim().length > 0,
            ),
          ),
        ).slice(0, PER_SCENARIO_SERVICE_LIMIT)
      : [...base.scenarios[sid].services];
    scenarios[sid] = { orbits, services };
  }
  const dismissedOrbits = Array.isArray(obj['dismissedOrbits'])
    ? Array.from(
        new Set(obj['dismissedOrbits'].filter((id): id is string => typeof id === 'string')),
      )
    : [];
  return {
    version: 1,
    active,
    dismissedOrbits,
    scenarios,
    customServices,
  };
}

export function loadScenariosState(): ScenariosPersistedState {
  const raw = workspaceStorage.getJson<unknown>(STORAGE_KEYS.scenarios, null);
  return normalizeScenariosState(raw);
}

export function saveScenariosState(state: ScenariosPersistedState): void {
  workspaceStorage.setJson(STORAGE_KEYS.scenarios, state);
}

export function resolveScenarioService(
  ref: string,
  customServices: readonly CustomScenarioService[],
): SatelliteLink | null {
  const extra = EXTRA_BY_ID.get(ref);
  if (extra) {
    return { name: extra.name, url: extra.url, plane: extra.plane };
  }
  if (ref.startsWith('preset:')) {
    const presetName = ref.slice('preset:'.length);
    const preset = PRESET_BY_NAME.get(presetName);
    if (preset) return preset;
  }
  if (ref.startsWith('custom:')) {
    const found = customServices.find((c) => c.id === ref);
    if (found) {
      return {
        name: found.name,
        url: found.url,
        plane: found.scenarioHint === 'work' ? 'Work & tools' : 'Feeds',
      };
    }
  }
  return null;
}

export function activeScenarioSatellites(
  state: ScenariosPersistedState,
  fallbackSatellites: readonly SatelliteLink[],
): readonly SatelliteLink[] {
  const activeIds: readonly EditableScenarioId[] = state.active.includes('all')
    ? EDITABLE_SCENARIO_IDS
    : state.active.filter((id): id is EditableScenarioId => id !== 'all');
  const seen = new Set<string>();
  const resolved: SatelliteLink[] = [];
  for (const sid of activeIds) {
    for (const ref of state.scenarios[sid].services) {
      const link = resolveScenarioService(ref, state.customServices);
      if (!link || seen.has(link.url)) continue;
      seen.add(link.url);
      resolved.push(link);
    }
  }
  return resolved.length > 0 ? resolved : fallbackSatellites;
}

/**
 * The Watch ids the active scenario board holds, or null on the ALL board (research Pattern 4).
 * The union of every active scenario's orbits; ids that are not Watches (e.g. `area-46`) are
 * harmless here because candidates are built from the Watch list.
 */
export function scenarioWatchIds(state: ScenariosPersistedState): ReadonlySet<string> | null {
  if (state.active.includes('all')) return null;
  const allowed = new Set<string>();
  for (const sid of state.active) {
    if (sid === 'all') continue;
    for (const id of state.scenarios[sid].orbits) allowed.add(id);
  }
  return allowed;
}

/** One engine board per scenario selection: `'all'`, or the sorted ids joined with `+`. */
export function boardKeyFor(active: readonly ScenarioId[]): string {
  if (active.length === 0 || active.includes('all')) return 'all';
  return [...new Set(active)].sort().join('+');
}

/**
 * Keep only the entries on the active scenario board. The board store already builds candidates
 * per scenario, so for its entries this is order-preserving and idempotent. It never falls back to
 * every entry: an empty scenario shows its empty state, and the header says how many Watches sit
 * outside it. Promoted Hub signals are not Watches and are on every board.
 */
export function filterEntriesByScenario(
  state: ScenariosPersistedState,
  entries: readonly RankedWatchEntry[],
): readonly RankedWatchEntry[] {
  const allowed = scenarioWatchIds(state);
  if (allowed === null) return entries;
  return entries.filter((entry) => allowed.has(entry.watch.id) || isHubSignalId(entry.watch.id));
}

export interface ScenariosContextValue {
  readonly state: ScenariosPersistedState;
  readonly isAllActive: boolean;
  /** The engine board key for the active selection (`boardKeyFor`). */
  readonly boardKey: string;
  /** The Watch ids on the active scenario board; null on ALL (`scenarioWatchIds`). */
  readonly watchIds: ReadonlySet<string> | null;
  readonly toggleScenario: (id: ScenarioId) => void;
  readonly filterEntries: (entries: readonly RankedWatchEntry[]) => readonly RankedWatchEntry[];
  readonly activeSatellites: (fallback: readonly SatelliteLink[]) => readonly SatelliteLink[];
  readonly toggleOrbitInScenario: (sid: EditableScenarioId, watchId: string) => void;
  readonly toggleServiceInScenario: (sid: EditableScenarioId, serviceRef: string) => void;
  readonly addCustomPortal: (
    sid: EditableScenarioId,
    name: string,
    url: string,
  ) => { ok: true; service: CustomScenarioService } | { ok: false; error: string };
  readonly removeCustomPortal: (serviceId: string) => void;
  readonly resetScenarios: () => void;
}

const ScenariosContext = createContext<ScenariosContextValue | null>(null);

export function ScenariosProvider({ children }: { readonly children: ReactNode }): JSX.Element {
  const storageAccountId = useSyncExternalStore(
    subscribeStorageAccount,
    getStorageAccountId,
    nullAccountId,
  );
  const [trackedAccountId, setTrackedAccountId] = useState<string | null>(storageAccountId);
  const [state, setState] = useState<ScenariosPersistedState>(() => loadScenariosState());

  if (storageAccountId !== trackedAccountId) {
    setTrackedAccountId(storageAccountId);
    setState(loadScenariosState());
  }

  const update = useCallback(
    (updater: (prev: ScenariosPersistedState) => ScenariosPersistedState): void => {
      setState((prev) => {
        const next = updater(prev);
        saveScenariosState(next);
        return next;
      });
    },
    [],
  );

  const toggleScenario = useCallback(
    (id: ScenarioId): void => {
      update((prev) => {
        if (id === 'all') return { ...prev, active: ['all'] };
        const current = prev.active.includes('all') ? [] : [...prev.active];
        const exists = current.includes(id);
        const next = exists ? current.filter((x) => x !== id) : [...current, id];
        if (next.length === 0 || next.length === EDITABLE_SCENARIO_IDS.length) {
          return { ...prev, active: ['all'] };
        }
        return { ...prev, active: next };
      });
    },
    [update],
  );

  const toggleOrbitInScenario = useCallback(
    (sid: EditableScenarioId, watchId: string): void => {
      update((prev) => {
        const cur = prev.scenarios[sid].orbits;
        const orbits = cur.includes(watchId)
          ? cur.filter((id) => id !== watchId)
          : [...cur, watchId];
        return {
          ...prev,
          scenarios: {
            ...prev.scenarios,
            [sid]: { ...prev.scenarios[sid], orbits },
          },
        };
      });
    },
    [update],
  );

  const toggleServiceInScenario = useCallback(
    (sid: EditableScenarioId, serviceRef: string): void => {
      update((prev) => {
        const cur = prev.scenarios[sid].services;
        const exists = cur.includes(serviceRef);
        const services = exists
          ? cur.filter((s) => s !== serviceRef)
          : [...cur, serviceRef].slice(0, PER_SCENARIO_SERVICE_LIMIT);
        return {
          ...prev,
          scenarios: {
            ...prev.scenarios,
            [sid]: { ...prev.scenarios[sid], services },
          },
        };
      });
    },
    [update],
  );

  const addCustomPortal = useCallback(
    (
      sid: EditableScenarioId,
      name: string,
      url: string,
    ): { ok: true; service: CustomScenarioService } | { ok: false; error: string } => {
      const normalized = normalizeCustomService({ name, url, scenarioHint: sid });
      if (!normalized) {
        return { ok: false, error: 'Enter a label and a valid https:// URL.' };
      }
      update((prev) => {
        const withoutDup = prev.customServices.filter((c) => c.id !== normalized.id);
        const curServices = prev.scenarios[sid].services;
        const nextServices = curServices.includes(normalized.id)
          ? curServices
          : [...curServices, normalized.id].slice(0, PER_SCENARIO_SERVICE_LIMIT);
        return {
          ...prev,
          customServices: [...withoutDup, normalized],
          scenarios: {
            ...prev.scenarios,
            [sid]: { ...prev.scenarios[sid], services: nextServices },
          },
        };
      });
      return { ok: true, service: normalized };
    },
    [update],
  );

  const removeCustomPortal = useCallback(
    (serviceId: string): void => {
      update((prev) => {
        const nextScenarios = { ...prev.scenarios };
        for (const sid of EDITABLE_SCENARIO_IDS) {
          nextScenarios[sid] = {
            ...nextScenarios[sid],
            services: nextScenarios[sid].services.filter((s) => s !== serviceId),
          };
        }
        return {
          ...prev,
          customServices: prev.customServices.filter((c) => c.id !== serviceId),
          scenarios: nextScenarios,
        };
      });
    },
    [update],
  );

  const resetScenarios = useCallback((): void => {
    const fresh = defaultScenariosState();
    saveScenariosState(fresh);
    setState(fresh);
  }, []);

  const boardKey = useMemo(() => boardKeyFor(state.active), [state.active]);
  const watchIds = useMemo(() => scenarioWatchIds(state), [state]);

  const value = useMemo<ScenariosContextValue>(
    () => ({
      state,
      isAllActive: state.active.includes('all'),
      boardKey,
      watchIds,
      toggleScenario,
      filterEntries: (entries) => filterEntriesByScenario(state, entries),
      activeSatellites: (fallback) => activeScenarioSatellites(state, fallback),
      toggleOrbitInScenario,
      toggleServiceInScenario,
      addCustomPortal,
      removeCustomPortal,
      resetScenarios,
    }),
    [
      state,
      boardKey,
      watchIds,
      toggleScenario,
      toggleOrbitInScenario,
      toggleServiceInScenario,
      addCustomPortal,
      removeCustomPortal,
      resetScenarios,
    ],
  );

  return <ScenariosContext.Provider value={value}>{children}</ScenariosContext.Provider>;
}

export function useScenarios(): ScenariosContextValue {
  const ctx = useContext(ScenariosContext);
  if (!ctx) throw new Error('useScenarios must be used inside <ScenariosProvider>');
  return ctx;
}

/** For providers that also render without scenarios (the board store): null means the ALL board. */
export function useOptionalScenarios(): ScenariosContextValue | null {
  return useContext(ScenariosContext);
}
