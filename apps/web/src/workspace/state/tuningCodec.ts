import type { TickerSpeed } from '../shell/Ticker';

export type TuningUiMode = 'simple' | 'advanced';
export type TuningPresetId = 'orient' | 'focus' | 'essential' | 'custom';
export type ReadingDepth = 'orient' | 'brief' | 'deep';
export type TickerStreamId = 'markets' | 'weather' | 'headlines';
/**
 * Max visible rows per list, on the core `IntakeTuning.dropCap` steps (D-23). The 5.1 values 4 and
 * 99 are read as 5 and 'all' so a stored or pasted 5.1 tuning keeps working.
 */
export type DropCap = 3 | 5 | 10 | 'all';

export interface TuningLedgerEntry {
  readonly at: string;
  readonly actor: 'user' | 'system';
  readonly reason: string;
  readonly code: string;
}

export interface TuningConfig {
  readonly uiMode: TuningUiMode;
  readonly preset: TuningPresetId;
  readonly depth: ReadingDepth;
  readonly halfLife: number;
  readonly diversity: number;
  readonly dropCap: DropCap;
  readonly mindfulGate: boolean;
  readonly essentialOnly: boolean;
  readonly stillMotion: boolean;
  readonly privacy: boolean;
  readonly tickerEnabled: boolean;
  readonly tickerSpeed: TickerSpeed;
  readonly tickerStreams: readonly TickerStreamId[];
  readonly mutedTopics: Readonly<Record<string, number>>;
  readonly ledger: readonly TuningLedgerEntry[];
}

export interface TuningPresetSpec {
  readonly id: Exclude<TuningPresetId, 'custom'>;
  readonly label: string;
  readonly summary: string;
  readonly depth: ReadingDepth;
  readonly halfLife: number;
  readonly diversity: number;
  readonly dropCap: DropCap;
  readonly mindfulGate: boolean;
  readonly essentialOnly: boolean;
  readonly stillMotion: boolean;
}

export const TICKER_STREAM_IDS: readonly TickerStreamId[] = ['markets', 'weather', 'headlines'];

export const TUNING_PRESETS: Record<Exclude<TuningPresetId, 'custom'>, TuningPresetSpec> = {
  orient: {
    id: 'orient',
    label: 'Orient',
    summary: 'Balanced 2-minute brief across all active topics with diverse sources.',
    depth: 'brief',
    halfLife: 72,
    diversity: 50,
    dropCap: 5,
    mindfulGate: false,
    essentialOnly: false,
    stillMotion: false,
  },
  focus: {
    id: 'focus',
    label: 'Focus',
    summary: '30-second scan with slower decay, still motion, and tighter per-topic caps.',
    depth: 'orient',
    halfLife: 108,
    diversity: 40,
    dropCap: 3,
    mindfulGate: true,
    essentialOnly: false,
    stillMotion: true,
  },
  essential: {
    id: 'essential',
    label: 'Essential only',
    summary: 'Quiet watch — keeps only Weather and Around town front and center.',
    depth: 'orient',
    halfLife: 96,
    diversity: 50,
    dropCap: 3,
    mindfulGate: true,
    essentialOnly: true,
    stillMotion: true,
  },
};

export function defaultTuning(): TuningConfig {
  return {
    uiMode: 'simple',
    preset: 'orient',
    depth: 'brief',
    halfLife: 72,
    diversity: 50,
    dropCap: 5,
    mindfulGate: false,
    essentialOnly: false,
    stillMotion: false,
    privacy: false,
    tickerEnabled: false,
    tickerSpeed: 'slow',
    tickerStreams: [...TICKER_STREAM_IDS],
    mutedTopics: {},
    ledger: [],
  };
}

/** Read any stored or decoded drop cap onto the core steps: 4 → 5 and 99 → 'all' (5.1 values). */
export function normalizeDropCap(raw: unknown, fallback: DropCap): DropCap {
  if (raw === 'all' || raw === 'ALL' || raw === 99 || raw === '99') return 'all';
  const n = Number(raw);
  if (n === 3) return 3;
  if (n === 4 || n === 5) return 5;
  if (n === 10) return 10;
  return fallback;
}

export function normalizeTuning(raw: unknown, now = Date.now()): TuningConfig {
  const base = defaultTuning();
  if (!raw || typeof raw !== 'object') return base;
  const obj = raw as Record<string, unknown>;

  const uiMode: TuningUiMode = obj['uiMode'] === 'advanced' ? 'advanced' : 'simple';
  const depth: ReadingDepth =
    obj['depth'] === 'orient' || obj['depth'] === 'brief' || obj['depth'] === 'deep'
      ? obj['depth']
      : base.depth;
  const preset: TuningPresetId =
    obj['preset'] === 'orient' ||
    obj['preset'] === 'focus' ||
    obj['preset'] === 'essential' ||
    obj['preset'] === 'custom'
      ? obj['preset']
      : base.preset;

  const rawHl = Number(obj['halfLife']);
  const halfLife = Math.max(24, Math.min(168, Math.round(rawHl || base.halfLife)));

  const rawDiv = Number(obj['diversity']);
  const diversity = Math.max(
    0,
    Math.min(50, Math.round(Number.isFinite(rawDiv) ? rawDiv : base.diversity)),
  );

  const dropCap = normalizeDropCap(obj['dropCap'], base.dropCap);

  const rawSpeed = obj['tickerSpeed'];
  const tickerSpeed: TickerSpeed =
    rawSpeed === 'gentle' || rawSpeed === 'slow' || rawSpeed === 'steady'
      ? rawSpeed
      : base.tickerSpeed;

  const tickerStreams: TickerStreamId[] = Array.isArray(obj['tickerStreams'])
    ? TICKER_STREAM_IDS.filter((id) => (obj['tickerStreams'] as unknown[]).includes(id))
    : [...base.tickerStreams];

  const mutedTopics: Record<string, number> = {};
  if (obj['mutedTopics'] && typeof obj['mutedTopics'] === 'object') {
    for (const [k, exp] of Object.entries(obj['mutedTopics'] as Record<string, unknown>)) {
      const ts = Number(exp);
      if (Number.isFinite(ts) && ts > now) {
        mutedTopics[k] = ts;
      }
    }
  }

  const ledger: TuningLedgerEntry[] = Array.isArray(obj['ledger'])
    ? (obj['ledger'] as TuningLedgerEntry[]).slice(0, 20)
    : [];

  return {
    uiMode,
    preset,
    depth,
    halfLife,
    diversity,
    dropCap,
    mindfulGate: Boolean(obj['mindfulGate']),
    essentialOnly: Boolean(obj['essentialOnly']),
    stillMotion: Boolean(obj['stillMotion']),
    privacy: Boolean(obj['privacy']),
    tickerEnabled: Boolean(obj['tickerEnabled']),
    tickerSpeed,
    tickerStreams,
    mutedTopics,
    ledger,
  };
}

/**
 * The 5.1 `DF-TUNE-v1::...` token encoder (alpha `board.js` grammar). It writes the core drop-cap
 * steps (`CAP-5`, `CAP-10`, `CAP-ALL`); the shareable export is the core `DF-TUNE-v1:{json}` code
 * (tuningBridge), and this format survives for 5.1 history entries and old pasted codes.
 */
export function encodeTuningCode(t: TuningConfig): string {
  const cap = t.dropCap === 'all' ? 'ALL' : String(t.dropCap);
  const tokens = [
    'DF-TUNE-v1',
    `PRE-${t.preset.toUpperCase()}`,
    `DEP-${t.depth.toUpperCase()}`,
    `HL-${t.halfLife}H`,
    `DIV-${t.diversity}`,
    `CAP-${cap}`,
    `MG-${t.mindfulGate ? '1' : '0'}`,
    `ESS-${t.essentialOnly ? '1' : '0'}`,
    `STL-${t.stillMotion ? '1' : '0'}`,
  ];
  if (t.tickerEnabled) {
    tokens.push('TKR-1', `TSPD-${t.tickerSpeed.toUpperCase()}`);
    const streamCode = t.tickerStreams.map((s) => s[0]?.toUpperCase() ?? '').join('') || 'NONE';
    tokens.push(`TSTR-${streamCode}`);
  }
  return tokens.join('::');
}

/**
 * The 5.1 `DF-TUNE-v1::...` token decoder (alpha `board.js` grammar), widened to read `CAP-10`;
 * `CAP-4` reads as 5 and `CAP-ALL` as 'all'.
 */
export function decodeTuningCode(raw: string): Partial<TuningConfig> | null {
  const str = String(raw || '')
    .trim()
    .toUpperCase();
  if (!str.startsWith('DF-TUNE-V1::') || str.length > 280) return null;

  const tokens = str.split('::').slice(1);
  const patch: Record<string, unknown> = { preset: 'custom' };
  let recognized = 0;

  for (const tok of tokens) {
    const pre = /^PRE-(ORIENT|FOCUS|ESSENTIAL|CUSTOM)$/.exec(tok);
    if (pre?.[1]) {
      patch['preset'] = pre[1].toLowerCase();
      recognized += 1;
      continue;
    }
    const dep = /^DEP-(ORIENT|BRIEF|DEEP)$/.exec(tok);
    if (dep?.[1]) {
      patch['depth'] = dep[1].toLowerCase();
      recognized += 1;
      continue;
    }
    const hl = /^HL-(\d{2,3})H$/.exec(tok);
    if (hl?.[1]) {
      patch['halfLife'] = Math.max(24, Math.min(168, Number(hl[1])));
      recognized += 1;
      continue;
    }
    const div = /^DIV-(\d{1,2})$/.exec(tok);
    if (div?.[1]) {
      patch['diversity'] = Math.max(0, Math.min(50, Number(div[1])));
      recognized += 1;
      continue;
    }
    const cap = /^CAP-(3|4|5|10|ALL)$/.exec(tok);
    if (cap?.[1]) {
      patch['dropCap'] = normalizeDropCap(cap[1], 5);
      recognized += 1;
      continue;
    }
    const mg = /^MG-(0|1)$/.exec(tok);
    if (mg?.[1]) {
      patch['mindfulGate'] = mg[1] === '1';
      recognized += 1;
      continue;
    }
    const ess = /^ESS-(0|1)$/.exec(tok);
    if (ess?.[1]) {
      patch['essentialOnly'] = ess[1] === '1';
      recognized += 1;
      continue;
    }
    const stl = /^STL-(0|1)$/.exec(tok);
    if (stl?.[1]) {
      patch['stillMotion'] = stl[1] === '1';
      recognized += 1;
      continue;
    }
    const tkr = /^TKR-(0|1)$/.exec(tok);
    if (tkr?.[1]) {
      patch['tickerEnabled'] = tkr[1] === '1';
      recognized += 1;
      continue;
    }
    const tspd = /^TSPD-(GENTLE|SLOW|STEADY)$/.exec(tok);
    if (tspd?.[1]) {
      patch['tickerSpeed'] = tspd[1].toLowerCase();
      recognized += 1;
      continue;
    }
    const tstr = /^TSTR-([MWH]{1,3}|NONE)$/.exec(tok);
    if (tstr?.[1]) {
      const code = tstr[1];
      const streams: TickerStreamId[] = [];
      if (code !== 'NONE') {
        if (code.includes('M')) streams.push('markets');
        if (code.includes('W')) streams.push('weather');
        if (code.includes('H')) streams.push('headlines');
      }
      patch['tickerStreams'] = streams;
      recognized += 1;
    }
  }

  return recognized > 0 ? (patch as Partial<TuningConfig>) : null;
}
