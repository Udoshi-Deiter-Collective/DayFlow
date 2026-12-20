import type { AnyFormInput, FormId } from '@dayflow/forms';
import { FORM_IDS } from '@dayflow/forms';
import type { PublisherMixRow, TopicVolumeRow } from '@dayflow/store';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  bindCardForms,
  bindHeroForm,
  bindSpreadForms,
  type CardTier,
  type DeskCardData,
  moonPhaseName,
  type SampleCardData,
  type WatchCardData,
  type WeatherDayCardData,
} from './cardBinding';
import { bindingFor, DEFAULT_WATCH_ORDER } from './watchBindings';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
// 2026-12-20T15:00:00Z — a fixed instant; the bindings never read the clock themselves.
const NOW = Date.UTC(2026, 11, 20, 15, 0, 0);
const NOW_HOUR = Math.floor(NOW / HOUR);

/** Deterministic hourly counts: a daily rhythm plus a desk-specific offset. */
const hourlyRows = (desk: string, days: number): readonly TopicVolumeRow[] => {
  const rows: TopicVolumeRow[] = [];
  for (let h = NOW_HOUR - days * 24 + 1; h <= NOW_HOUR; h += 1) {
    const n = 1 + ((h * 7 + desk.length) % 5);
    rows.push({ desk, hour: h, n, lastIngestedAt: h * HOUR + 60_000 });
  }
  return rows;
};

const PUBLISHERS: readonly PublisherMixRow[] = [
  { publisher: 'Reuters', n: 40 },
  { publisher: 'AP', n: 32 },
  { publisher: 'BBC', n: 20 },
  { publisher: 'NPR', n: 12 },
  { publisher: 'Guardian', n: 9 },
  { publisher: 'Axios', n: 4 },
  { publisher: 'Vox', n: 3 },
  { publisher: 'Wired', n: 1 },
];

const deskData = (desk: string, historyDays = 28): DeskCardData => ({
  kind: 'desk',
  desk,
  label: `${desk[0]?.toUpperCase() ?? ''}${desk.slice(1)} news`,
  nowMs: NOW,
  hourly: hourlyRows(desk, historyDays),
  publishers: PUBLISHERS,
  windowHours: 3,
  historyDays,
});

const weatherData = (): WeatherDayCardData => ({
  kind: 'weather-day',
  nowMs: NOW,
  sunriseMs: Date.UTC(2026, 11, 20, 12, 0, 0),
  sunsetMs: Date.UTC(2026, 11, 20, 21, 0, 0),
  moonPhaseFraction: 0.5,
  holidays: [
    { name: 'New Year', atMs: Date.UTC(2027, 0, 1) },
    { name: 'Christmas Day', atMs: Date.UTC(2026, 11, 25) },
    { name: 'Far Future Day', atMs: Date.UTC(2027, 3, 1) },
  ],
  conditions: 'Light snow',
  temperatureC: -2,
});

const sampleData = (): SampleCardData => ({
  kind: 'sample',
  label: 'Live music',
  note: 'Nova Nights moved to 8:30 PM',
});

const dataFor = (watchId: string): WatchCardData => {
  const binding = bindingFor(watchId);
  if (binding.kind === 'desk' && binding.desk !== null) return deskData(binding.desk);
  if (binding.kind === 'weather-day') return weatherData();
  return sampleData();
};

const formsOf = (inputs: readonly AnyFormInput[]): readonly FormId[] => inputs.map((i) => i.form);

const comparatorLabel = (input: AnyFormInput): string | null => {
  if (!('comparator' in input)) return null;
  const c = input.comparator;
  return c.kind === 'priorPeriod' ? c.period : c.label;
};

const QUANTITATIVE: ReadonlySet<FormId> = new Set<FormId>(
  FORM_IDS.filter((f) => f !== 'status-list' && f !== 'horizon-strip'),
);

const allOutputs = (data: WatchCardData): readonly AnyFormInput[] => [
  ...(['hero', 'primary', 'standard', 'compact'] as const).flatMap((t: CardTier) =>
    bindCardForms(data, t),
  ),
  bindHeroForm(data),
  ...bindSpreadForms(data),
];

describe('desk card bindings', () => {
  it('standard tier → one stat-tile with a baseline comparator naming the desk', () => {
    const forms = bindCardForms(deskData('world'), 'standard');
    expect(formsOf(forms)).toEqual(['stat-tile']);
    const [tile] = forms;
    if (tile?.form !== 'stat-tile') throw new Error('expected stat-tile');
    expect(tile.comparator.kind).toBe('baseline');
    expect(tile.label).toContain('World news');
    expect(comparatorLabel(tile)).toContain('World news');
    expect(tile.value).toBeGreaterThan(0);
  });

  it('primary tier adds a 24-hour sparkline; compact keeps the stat-tile only', () => {
    const primary = bindCardForms(deskData('world'), 'primary');
    expect(formsOf(primary)).toEqual(['stat-tile', 'sparkline']);
    const spark = primary[1];
    if (spark?.form !== 'sparkline') throw new Error('expected sparkline');
    expect(spark.series).toHaveLength(24);
    expect(formsOf(bindCardForms(deskData('world'), 'compact'))).toEqual(['stat-tile']);
    expect(formsOf(bindCardForms(deskData('world'), 'hero'))).toEqual(['hero']);
  });

  it('hero counts stories in the lens window against a baseline (priorPeriod when provisional)', () => {
    const data = deskData('tech');
    const hero = bindHeroForm(data);
    if (hero.form !== 'hero') throw new Error('expected hero');
    const expected = data.hourly
      .filter((r) => r.hour > NOW_HOUR - data.windowHours)
      .reduce((s, r) => s + r.n, 0);
    expect(hero.value).toBe(expected);
    expect(hero.comparator.kind).toBe('baseline');
    const early = bindHeroForm(deskData('tech', 3));
    if (early.form !== 'hero') throw new Error('expected hero');
    expect(early.comparator.kind).toBe('priorPeriod');
  });

  it('spread → baseline-band, heat-grid, flow, bullet in order with the documented shapes', () => {
    const spread = bindSpreadForms(deskData('world'));
    expect(formsOf(spread)).toEqual(['baseline-band', 'heat-grid', 'flow', 'bullet']);
    const [band, grid, flow, bullet] = spread;
    if (band?.form !== 'baseline-band') throw new Error('band');
    expect(band.series).toHaveLength(28);
    expect(band.envelope).toHaveLength(28);
    for (const e of band.envelope) expect(e.lo).toBeLessThanOrEqual(e.hi);
    if (grid?.form !== 'heat-grid') throw new Error('grid');
    expect(grid.rows).toBe(7);
    expect(grid.cols).toBe(24);
    expect(grid.cells).toHaveLength(7 * 24);
    if (flow?.form !== 'flow') throw new Error('flow');
    expect(flow.classes.map((c) => c.name)).toEqual([
      'Reuters',
      'AP',
      'BBC',
      'NPR',
      'Guardian',
      'Other',
    ]);
    expect(flow.classes.map((c) => c.slot)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(flow.classes[5]?.amount).toBe(8);
    if (bullet?.form !== 'bullet') throw new Error('bullet');
    expect(bullet.bands.map((b) => b.tone)).toEqual(['good', 'warning', 'serious']);
    expect(bullet.comparator.kind).toBe('target');
    const usual = bullet.comparator.kind === 'target' ? bullet.comparator.value : 0;
    expect(bullet.max).toBeGreaterThanOrEqual(1.5 * usual);
  });

  it('omits Other when a desk has five or fewer publishers', () => {
    const data: DeskCardData = { ...deskData('social'), publishers: PUBLISHERS.slice(0, 3) };
    const flow = bindSpreadForms(data).find((f) => f.form === 'flow');
    if (flow?.form !== 'flow') throw new Error('flow');
    expect(flow.classes.map((c) => c.name)).toEqual(['Reuters', 'AP', 'BBC']);
  });

  it('provisional desk (< 7 days) drops baseline-band and bullet and says it is still learning', () => {
    const spread = bindSpreadForms(deskData('culture', 4));
    expect(formsOf(spread)).toEqual(['heat-grid', 'flow', 'status-list']);
    const status = spread[2];
    if (status?.form !== 'status-list') throw new Error('status');
    expect(status.rows[0]?.label).toBe('Still learning your usual');
  });

  it('handles an empty desk without NaN', () => {
    const empty: DeskCardData = { ...deskData('local'), hourly: [], publishers: [] };
    const json = JSON.stringify(allOutputs(empty));
    expect(json).not.toContain('NaN');
    expect(json).not.toContain('null');
  });
});

describe('Weather & day bindings (D-32)', () => {
  it('card → arc-meter of daylight elapsed between sunrise and sunset', () => {
    const forms = bindCardForms(weatherData(), 'standard');
    expect(formsOf(forms)).toEqual(['arc-meter']);
    const [arc] = forms;
    if (arc?.form !== 'arc-meter') throw new Error('arc');
    expect(arc.min).toBe(0);
    expect(arc.max).toBe(1);
    expect(arc.value).toBeCloseTo(3 / 9, 6);
  });

  it('spread → arc-meter, horizon-strip (sunrise, sunset, next holiday ≤ 30 d), status-list', () => {
    const spread = bindSpreadForms(weatherData());
    expect(formsOf(spread)).toEqual(['arc-meter', 'horizon-strip', 'status-list']);
    const strip = spread[1];
    if (strip?.form !== 'horizon-strip') throw new Error('strip');
    expect(strip.nowMs).toBe(NOW);
    expect(strip.events.map((e) => e.label)).toEqual(['Sunrise', 'Sunset', 'Christmas Day']);
    const status = spread[2];
    if (status?.form !== 'status-list') throw new Error('status');
    expect(status.rows.map((r) => r.value)).toEqual([
      'Full moon',
      'Christmas Day in 5 days',
      'Light snow, -2 °C',
    ]);
    expect(status.rows.length).toBeLessThanOrEqual(5);
  });

  it('degrades honestly when sun times and holidays are missing', () => {
    const data: WeatherDayCardData = {
      ...weatherData(),
      sunriseMs: null,
      sunsetMs: null,
      moonPhaseFraction: null,
      holidays: [],
      conditions: null,
      temperatureC: null,
    };
    expect(formsOf(bindCardForms(data, 'standard'))).toEqual(['status-list']);
    const spread = bindSpreadForms(data);
    expect(formsOf(spread)).toEqual(['status-list']);
    expect(JSON.stringify(spread)).not.toContain('NaN');
  });

  it('clamps daylight elapsed to 0..1 before sunrise and after sunset', () => {
    const before = bindCardForms({ ...weatherData(), nowMs: NOW - 6 * HOUR }, 'compact')[0];
    const after = bindCardForms({ ...weatherData(), nowMs: NOW + 12 * HOUR }, 'compact')[0];
    expect(before?.form === 'arc-meter' && before.value).toBe(0);
    expect(after?.form === 'arc-meter' && after.value).toBe(1);
  });

  it('names the moon phase by eighths, matching the solar-lunar connector', () => {
    expect(moonPhaseName(0)).toBe('New moon');
    expect(moonPhaseName(0.13)).toBe('Waxing crescent');
    expect(moonPhaseName(0.25)).toBe('First quarter');
    expect(moonPhaseName(0.4)).toBe('Waxing gibbous');
    expect(moonPhaseName(0.5)).toBe('Full moon');
    expect(moonPhaseName(0.63)).toBe('Waning gibbous');
    expect(moonPhaseName(0.75)).toBe('Last quarter');
    expect(moonPhaseName(0.9)).toBe('Waning crescent');
    expect(moonPhaseName(1)).toBe('New moon');
    expect(moonPhaseName(-0.25)).toBe('Last quarter');
  });

  it('says "today" for a holiday happening today', () => {
    const data = { ...weatherData(), holidays: [{ name: 'Solstice', atMs: Date.UTC(2026, 11, 20) }] };
    const status = bindSpreadForms(data).find((f) => f.form === 'status-list');
    if (status?.form !== 'status-list') throw new Error('status');
    expect(status.rows.map((r) => r.value)).toContain('Solstice today');
  });
});

describe('sample bindings (T-05-09-02)', () => {
  it('binds to a status-list whose first row is "Sample" and carries no comparator anywhere', () => {
    for (const out of allOutputs(sampleData())) {
      expect(out.form).toBe('status-list');
      if (out.form !== 'status-list') continue;
      expect(out.rows[0]).toMatchObject({ label: 'Sample', status: 'good' });
      expect('comparator' in out).toBe(false);
    }
    expect(JSON.stringify(allOutputs(sampleData()))).not.toMatch(/comparator|baseline/i);
  });
});

describe('default Watch set coverage (ADR-0009)', () => {
  const everything = DEFAULT_WATCH_ORDER.flatMap((id) => allOutputs(dataFor(id)));

  it('exercises all ten FORM_IDS (nine forms + hero)', () => {
    expect(new Set(formsOf(everything))).toEqual(new Set(FORM_IDS));
  });

  it('never emits a pie, donut or dual-axis shape', () => {
    const json = JSON.stringify(everything).toLowerCase();
    expect(json).not.toMatch(/pie|donut|dual|y2|secondaryaxis/);
    for (const out of everything) expect(FORM_IDS).toContain(out.form);
  });

  it('gives every quantitative input a non-empty comparator label', () => {
    for (const out of everything) {
      if (!QUANTITATIVE.has(out.form)) continue;
      const label = comparatorLabel(out);
      expect(label, out.form).toBeTruthy();
      expect(label?.trim().length ?? 0, out.form).toBeGreaterThan(0);
    }
  });
});

describe('purity', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('is deterministic and never reads the clock', () => {
    vi.spyOn(Date, 'now').mockImplementation(() => {
      throw new Error('Date.now read');
    });
    for (const id of DEFAULT_WATCH_ORDER) {
      expect(allOutputs(dataFor(id))).toEqual(allOutputs(dataFor(id)));
    }
  });
});
