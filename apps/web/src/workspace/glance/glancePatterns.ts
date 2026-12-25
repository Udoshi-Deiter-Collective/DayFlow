import type { SatelliteLink } from '../state/satellitesStore';
import type { GlancePatterns, GlancePrefs, GlanceTask } from './glanceStore';

export function todayDateKey(nowMs = Date.now()): string {
  const d = new Date(nowMs);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function formatHourLabel(hour: number): string {
  const h = ((hour % 24) + 24) % 24;
  if (h === 0) return '12 AM';
  if (h === 12) return '12 PM';
  return h < 12 ? `${h} AM` : `${h - 12} PM`;
}

export function isQuietHoursNow(
  prefs: Pick<GlancePrefs, 'quietEnabled' | 'quietStart' | 'quietEnd'>,
  nowMs = Date.now(),
): boolean {
  if (!prefs.quietEnabled) return false;
  const parseMin = (hhmm: string): number => {
    const [h, m] = hhmm.split(':').map(Number);
    return (Number.isFinite(h) ? (h ?? 0) : 0) * 60 + (Number.isFinite(m) ? (m ?? 0) : 0);
  };
  const now = new Date(nowMs);
  const cur = now.getHours() * 60 + now.getMinutes();
  const start = parseMin(prefs.quietStart);
  const end = parseMin(prefs.quietEnd);
  if (start === end) return false;
  return start < end ? cur >= start && cur < end : cur >= start || cur < end;
}

export function recordSessionStart(
  patterns: GlancePatterns,
  tracking: boolean,
  nowMs = Date.now(),
): GlancePatterns {
  if (!tracking) return patterns;
  const isNewSession = !patterns.lastVisitAt || nowMs - patterns.lastVisitAt > 20 * 60_000;
  const key = todayDateKey(nowMs);
  const activeDays = patterns.activeDays.includes(key)
    ? patterns.activeDays
    : [...patterns.activeDays, key].slice(-60);
  const d = new Date(nowMs);
  const hours = [...patterns.hours];
  const weekdays = [...patterns.weekdays];
  if (isNewSession) {
    const h = d.getHours();
    const w = d.getDay();
    hours[h] = (hours[h] ?? 0) + 1;
    weekdays[w] = (weekdays[w] ?? 0) + 1;
  }
  return {
    ...patterns,
    sessions: isNewSession ? patterns.sessions + 1 : patterns.sessions,
    lastVisitAt: nowMs,
    activeDays,
    hours,
    weekdays,
  };
}

export function recordChatInteraction(
  patterns: GlancePatterns,
  tracking: boolean,
  nowMs = Date.now(),
): GlancePatterns {
  if (!tracking) return patterns;
  const h = new Date(nowMs).getHours();
  const hours = [...patterns.hours];
  hours[h] = (hours[h] ?? 0) + 1;
  return {
    ...patterns,
    hours,
    actions: {
      ...patterns.actions,
      glance_chat: (patterns.actions['glance_chat'] ?? 0) + 1,
    },
    recent: [...patterns.recent, { type: 'chat', label: 'Glance chat', at: nowMs }].slice(-140),
  };
}

export function recordOrbitVisit(
  patterns: GlancePatterns,
  orbitId: string,
  orbitName: string,
  explored: boolean,
  tracking: boolean,
  nowMs = Date.now(),
): GlancePatterns {
  if (!tracking || !orbitId) return patterns;
  const cur = patterns.orbits[orbitId] ?? { views: 0, explores: 0, dwellSec: 0, lastAt: 0 };
  const h = new Date(nowMs).getHours();
  const hours = [...patterns.hours];
  hours[h] = (hours[h] ?? 0) + 1;
  return {
    ...patterns,
    hours,
    orbits: {
      ...patterns.orbits,
      [orbitId]: {
        views: cur.views + 1,
        explores: cur.explores + (explored ? 1 : 0),
        dwellSec: cur.dwellSec,
        name: orbitName.slice(0, 60),
        lastAt: nowMs,
      },
    },
    recent: [
      ...patterns.recent,
      { type: explored ? 'explore' : 'orbit', label: orbitName.slice(0, 60), at: nowMs },
    ].slice(-140),
  };
}

export function recordScenarioUsage(
  patterns: GlancePatterns,
  scenarioId: string,
  tracking: boolean,
  nowMs = Date.now(),
): GlancePatterns {
  if (!tracking || !scenarioId) return patterns;
  const cur = patterns.scenarios[scenarioId] ?? {
    switches: 0,
    hours: new Array<number>(24).fill(0),
    lastAt: 0,
  };
  const h = new Date(nowMs).getHours();
  const nextHours = [...cur.hours];
  nextHours[h] = (nextHours[h] ?? 0) + 1;
  return {
    ...patterns,
    scenarios: {
      ...patterns.scenarios,
      [scenarioId]: {
        switches: cur.switches + 1,
        hours: nextHours,
        lastAt: nowMs,
      },
    },
    recent: [...patterns.recent, { type: 'scenario', label: scenarioId, at: nowMs }].slice(-140),
  };
}

export function recordSatelliteUsage(
  patterns: GlancePatterns,
  name: string,
  url: string | undefined,
  tracking: boolean,
  nowMs = Date.now(),
): GlancePatterns {
  if (!tracking || !name.trim()) return patterns;
  const key = name.trim().slice(0, 60);
  const cur = patterns.satellites[key] ?? { clicks: 0, lastAt: 0 };
  return {
    ...patterns,
    satellites: {
      ...patterns.satellites,
      [key]: {
        clicks: cur.clicks + 1,
        ...(url && /^https:\/\//i.test(url) ? { url } : cur.url ? { url: cur.url } : {}),
        lastAt: nowMs,
      },
    },
    recent: [...patterns.recent, { type: 'satellite', label: key, at: nowMs }].slice(-140),
  };
}

export function recordQueryInterest(
  patterns: GlancePatterns,
  term: string,
  bucket: 'searches' | 'misses',
  tracking: boolean,
): GlancePatterns {
  if (!tracking) return patterns;
  const key = term.trim().toLowerCase().slice(0, 60);
  if (!key) return patterns;
  const map = bucket === 'searches' ? patterns.searches : patterns.misses;
  const updated = { ...map, [key]: (map[key] ?? 0) + 1 };
  return bucket === 'searches'
    ? { ...patterns, searches: updated }
    : { ...patterns, misses: updated };
}

export function updateMetricBaselines(
  patterns: GlancePatterns,
  temp: number | null,
  marketDeltas: Readonly<Record<string, number>>,
): GlancePatterns {
  const prevTemp = patterns.baselines.tempEma;
  const tempEma =
    temp !== null && Number.isFinite(temp)
      ? prevTemp === null
        ? temp
        : Math.round((prevTemp * 0.8 + temp * 0.2) * 10) / 10
      : prevTemp;
  const marketDeltaEma: Record<string, number> = { ...patterns.baselines.marketDeltaEma };
  for (const [asset, delta] of Object.entries(marketDeltas)) {
    if (!Number.isFinite(delta)) continue;
    const prev = marketDeltaEma[asset];
    const abs = Math.abs(delta);
    marketDeltaEma[asset] =
      prev === undefined ? abs : Math.round((prev * 0.8 + abs * 0.2) * 100) / 100;
  }
  return {
    ...patterns,
    baselines: { tempEma, marketDeltaEma },
  };
}

export function detectPatternAnomalies(input: {
  readonly patterns: GlancePatterns;
  readonly temp: number | null;
  readonly unitSymbol: string;
  readonly condition: string;
  readonly marketQuotes?: readonly { readonly asset: string; readonly changePct: number }[];
  readonly privacyCurtain: boolean;
}): readonly string[] {
  const alerts: string[] = [];
  if (
    input.temp !== null &&
    input.patterns.baselines.tempEma !== null &&
    Math.abs(input.temp - input.patterns.baselines.tempEma) >= 12
  ) {
    const diff = Math.round(input.temp - input.patterns.baselines.tempEma);
    alerts.push(
      `Temperature is ${Math.abs(diff)}${input.unitSymbol} ${diff > 0 ? 'warmer' : 'cooler'} than your recent baseline (${input.condition}).`,
    );
  }
  if (/thunderstorm|heavy snow|heavy rain|severe|storm/i.test(input.condition)) {
    alerts.push(`Weather alert: ${input.condition}.`);
  }
  if (!input.privacyCurtain && input.marketQuotes) {
    for (const q of input.marketQuotes) {
      const base = input.patterns.baselines.marketDeltaEma[q.asset] ?? 2.5;
      if (Math.abs(q.changePct) >= Math.max(4.5, base * 2)) {
        alerts.push(
          `${q.asset} moved ${q.changePct > 0 ? '+' : ''}${q.changePct.toFixed(1)}% (unusually sharp swing).`,
        );
      }
    }
  }
  return alerts.slice(0, 3);
}

export interface PatternSummary {
  readonly sessions: number;
  readonly activeDays: number;
  readonly peakHour: number;
  readonly peakLabel: string;
  readonly hours: readonly number[];
  readonly topOrbits: readonly {
    readonly id: string;
    readonly name: string;
    readonly score: number;
  }[];
  readonly topSatellites: readonly { readonly name: string; readonly clicks: number }[];
  readonly suggestedScenario: 'personal' | 'work' | 'school' | null;
  readonly nudge: string | null;
}

export function summarizePatterns(
  patterns: GlancePatterns,
  orbitNameById: Readonly<Record<string, string>> = {},
  nowMs = Date.now(),
): PatternSummary {
  let peakHour = 0;
  let peakVal = 0;
  patterns.hours.forEach((v, i) => {
    if (v > peakVal) {
      peakVal = v;
      peakHour = i;
    }
  });

  const topOrbits = Object.entries(patterns.orbits)
    .map(([id, o]) => ({
      id,
      name: orbitNameById[id] ?? o.name ?? id,
      score: o.views + o.explores * 3 + Math.round(o.dwellSec / 30),
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 4);

  const topSatellites = Object.entries(patterns.satellites)
    .map(([name, s]) => ({ name, clicks: s.clicks }))
    .sort((a, b) => b.clicks - a.clicks)
    .slice(0, 4);

  const currentHour = new Date(nowMs).getHours();
  let suggestedScenario: 'personal' | 'work' | 'school' | null = null;
  let bestScenarioScore = 2; // require at least 3 switches around this hour
  for (const sc of ['work', 'school', 'personal'] as const) {
    const rec = patterns.scenarios[sc];
    if (!rec) continue;
    const score =
      (rec.hours[currentHour] ?? 0) +
      (rec.hours[(currentHour + 23) % 24] ?? 0) * 0.5 +
      (rec.hours[(currentHour + 1) % 24] ?? 0) * 0.5;
    if (score > bestScenarioScore) {
      bestScenarioScore = score;
      suggestedScenario = sc;
    }
  }

  let nudge: string | null = null;
  const today = todayDateKey(nowMs);
  if (patterns.lastBriefDay !== today && currentHour >= 6 && currentHour <= 11) {
    nudge = 'Ready for your morning briefing?';
  } else if (suggestedScenario) {
    const lbl = suggestedScenario[0]!.toUpperCase() + suggestedScenario.slice(1);
    nudge = `You usually switch to ${lbl} around ${formatHourLabel(currentHour)}.`;
  } else if (topOrbits[0]) {
    nudge = `Your top orbit lately is ${topOrbits[0].name}.`;
  }

  return {
    sessions: patterns.sessions,
    activeDays: patterns.activeDays.length,
    peakHour,
    peakLabel: peakVal > 0 ? formatHourLabel(peakHour) : 'Learning…',
    hours: patterns.hours,
    topOrbits,
    topSatellites,
    suggestedScenario,
    nudge,
  };
}

export function recommendSatellite(
  patterns: GlancePatterns,
  directory: readonly SatelliteLink[],
  pinnedNames: ReadonlySet<string>,
): { readonly site: SatelliteLink; readonly count: number } | null {
  let best: { site: SatelliteLink; count: number } | null = null;
  const counts: Record<string, number> = { ...patterns.searches };
  for (const [k, v] of Object.entries(patterns.misses)) {
    counts[k] = (counts[k] ?? 0) + v;
  }
  for (const site of directory) {
    const lower = site.name.toLowerCase();
    if (pinnedNames.has(lower)) continue;
    const count = counts[lower] ?? 0;
    if (count >= 2 && (!best || count > best.count)) {
      best = { site, count };
    }
  }
  return best;
}

export interface ProactiveHint {
  readonly text: string;
  readonly prompt: string;
  readonly urgent?: boolean;
}

/** A date without a time is over when its day is, where the person is. */
export const isPastDue = (dueAt: string | undefined, now: number): boolean => {
  if (!dueAt) return false;
  const end = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(dueAt) ? `${dueAt}T23:59:59.999` : dueAt);
  return end < now;
};

export function computeProactiveHint(input: {
  readonly patterns: GlancePatterns;
  readonly tasks: readonly GlanceTask[];
  readonly anomalies: readonly string[];
  readonly activeScenario: string;
  readonly privacyCurtain: boolean;
  readonly quietNow: boolean;
  readonly nowMs?: number;
}): ProactiveHint | null {
  if (input.privacyCurtain || input.quietNow) return null;
  const now = input.nowMs ?? Date.now();

  if (input.anomalies.length > 0) {
    return {
      text: input.anomalies[0]!,
      prompt: '/anomalies',
      urgent: true,
    };
  }

  const overdue = input.tasks.filter((t) => !t.done && isPastDue(t.dueAt, now));
  if (overdue.length > 0) {
    return {
      text: `${overdue.length} overdue task${overdue.length === 1 ? '' : 's'} — "${overdue[0]!.text.slice(0, 36)}"`,
      prompt: '/tasks',
      urgent: true,
    };
  }

  const pat = summarizePatterns(input.patterns, {}, now);
  if (pat.suggestedScenario && pat.suggestedScenario !== input.activeScenario) {
    const lbl = pat.suggestedScenario[0]!.toUpperCase() + pat.suggestedScenario.slice(1);
    return {
      text: `Usually ${lbl} mode right now — switch?`,
      prompt: `/${pat.suggestedScenario}`,
    };
  }

  const today = todayDateKey(now);
  const hour = new Date(now).getHours();
  if (input.patterns.lastBriefDay !== today && hour >= 6 && hour <= 11) {
    return {
      text: 'Good morning — want your 30-second brief?',
      prompt: '/brief',
    };
  }

  const openHigh = input.tasks.filter((t) => !t.done && t.priority === 'high');
  if (openHigh.length > 0) {
    return {
      text: `${openHigh.length} high-priority task${openHigh.length === 1 ? '' : 's'} open today`,
      prompt: '/brief',
    };
  }

  return null;
}
