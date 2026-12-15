# Widget SDK

`@widgethub/sdk` — Apache 2.0. Normative source: PRD §10.

```bash
npx create-widgethub-widget my-widget
cd my-widget && pnpm dev     # local harness: synthetic + (with consent) your own signals
```

The harness renders your widget at **every size tier, in both themes, under three CVD simulations, with reduced motion, and with a screen-reader transcript view.** If it looks right in the harness it looks right on a board.

---

## The shape of a widget

A widget is three things: a **manifest** (the contract), a pure **`derive`** (signals → metrics), and a declarative **`render`** (metrics → a form from the grammar).

```ts
import { defineWidget, forms, compare } from '@widgethub/sdk';

export default defineWidget({
  manifest: {
    id: 'com.example.water',
    version: '1.0.0',
    name: 'Water today',
    summary: 'How much water you drank today compared with your usual.',
    lifeArea: 'health',
    forms: ['arcMeter', 'bullet', 'statTile'],      // degradation ladder
    metrics: [{ key: 'health.water.daily', unit: 'ml' }],
    comparator: { kind: 'target', source: 'user.preference.waterTargetMl' },
    cadence: { expected: '1h', min: '5m' },
    scopes: ['health.read.hydration'],
    sizes: { min: '2x1', preferred: '3x2' },
    a11y: {
      summaryTemplate: '{value} of {target} millilitres of water today, {pct} percent of your goal.',
      tableColumns: ['Time', 'Amount (ml)', 'Running total'],
    },
    privacy: { dataClass: 'health', leavesDevice: false, retention: '400d' },
    i18n: { units: 'locale', rtlSafe: true },
  },

  derive({ signals, window, prefs }) {              // pure — no I/O, no DOM
    const total = signals.sum('health.water', { window: window.today });
    return { value: total, comparator: compare.toTarget(total, prefs.waterTargetMl), confidence: 1 };
  },

  render({ metrics, tier }) {                       // declarative — cannot emit markup
    return forms.arcMeter({
      value: metrics.value,
      max: metrics.comparator.target,
      label: 'Water today',
      severity: 'progress',
      tier,
    });
  },
});
```

---

## Five manifest fields are release gates, not metadata

A widget **cannot ship** without these. The linter rejects before review does.

| Field | Why it gates |
|---|---|
| `comparator` | **No naked numbers.** A value with nothing to compare it to is a trivia item, and trivia items are noise. |
| `a11y.summaryTemplate` | A one-sentence spoken form carrying the widget's entire meaning. **If you cannot summarize it in a sentence, it is doing too much.** |
| `a11y.tableColumns` | Every visual form has a table-view twin. No value is reachable only through a chart, a color, or a tooltip. |
| `scopes` | Least-privilege, enumerated, shown to the user in plain language at install. |
| `privacy` | Data class, whether anything leaves the device, retention — surfaced before install. |

---

## Why `render` is declarative

Your widget composes forms from the grammar; it **cannot emit arbitrary DOM**. One decision delivers four things:

1. The fixed visual grammar is **structurally enforced**, not review-enforced
2. **Accessibility is inherited** rather than re-implemented per widget
3. **Native rendering on iOS/Android widget extensions** becomes possible from the same definition
4. The sandbox's attack surface is a **serializable form tree**, not a DOM

---

## The sandbox

Third-party code runs in a locked-down Web Worker (web/desktop) or a JS isolate (mobile).

| Constraint | Detail |
|---|---|
| **No network access** | None. Data arrives only as Signals the host fetched under a scope the user granted. **A widget cannot phone home, therefore a widget cannot exfiltrate.** |
| **No DOM, no storage, no timers** | Beyond a host-driven tick |
| **CPU and memory ceilings** | `derive` gets 50 ms CPU and a 16 MB heap. Exceeding either kills the widget and marks it `stalled` with a visible reason. |
| **Structured-clone boundary only** | No shared memory, no `SharedArrayBuffer` |
| **No cross-widget access** | No reading another widget's data, no enumerating installed widgets, no store access beyond your declared bindings |

This is stricter than a normal plugin model, deliberately. WidgetHub holds calendar, financial, health, and message-metadata signals *simultaneously* — a conventional "plugins can fetch" model would make a single malicious widget a catastrophic breach. The restriction costs real capability; we are paying it on purpose.

## Capability scopes

Declared, least-privilege, plain-language at install, **revocable per widget without uninstalling**.

```
calendar.read              location.coarse
finance.read.aggregate     email.metadata
finance.read.transactions   health.read.<metric-family>
notify.t2
```

**`finance.read.aggregate` yields category sums only.** Itemized transactions require the separate, more prominently consented `finance.read.transactions`. Design for the aggregate scope wherever possible — it will be granted far more often.

---

## Publishing

| Gate | Automated | Human |
|---|:-:|:-:|
| Manifest schema | ● | |
| Comparator present | ● | |
| a11y fields present | ● | |
| Palette validator (if themed) | ● | |
| Bundle size | ● | |
| Scope minimality | ● | ● |
| Static analysis | ● | |
| `finance.*` / `health.*` / `email.*` / `location.*` | | **● required** |

Bundles are **content-addressed and signed**; clients verify before execution. A version that **widens scopes requires explicit re-consent and does not auto-update.** Verified publishers must ship **reproducible builds** — the published bundle must rebuild from the tagged source.

**Revenue:** free and paid widgets, 85/15 split, **0% for registered nonprofits**.

**Ranking is by _retained_ installs** (installed and still active at 30 days), never raw installs or recency. Ranking by installs rewards launch marketing; ranking by retention rewards usefulness.

**Every listing shows** scopes, whether data leaves the device, retention, bundle size, median CPU per tick, publisher identity, and the full source link for open-source widgets.

**Kill switch:** a signed revocation list disables a malicious widget on next launch, with a clear user-facing explanation of what was disabled and why.

---

## Natural-language authoring

Users create widgets by sentence. The pipeline: utterance → intent parse → metric resolution against the user's *available* sources → form selection by the grammar rules → comparator selection → **a preview rendered from real data** → accept.

**The LLM proposes; it never writes a widget directly.** Output is a `WidgetManifest` validated against the same schema and linter as yours, including the comparator gate. If a required source is missing the response is a specific actionable gap, never a silently empty widget. If two forms are plausible, both previews are shown and the user picks — ambiguity is surfaced, not guessed.

## Checklist before you publish

- [ ] `derive` is pure — no I/O, no `Date.now()` (use the injected clock), no randomness
- [ ] Renders legibly at `sizes.min` and degrades correctly down the ladder
- [ ] Comparator is meaningful, not decorative
- [ ] `summaryTemplate` conveys the whole meaning spoken aloud
- [ ] Table columns cover every value shown visually
- [ ] Scopes are the narrowest that work
- [ ] Handles `warming` (no baseline yet) and `stalled` (source failed) states
- [ ] Tested in both themes and all three CVD simulations
- [ ] Copy at a 9th-grade reading level; units, period, and comparator stated
