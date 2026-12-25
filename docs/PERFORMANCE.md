# Performance

Measured numbers per release, on named hardware. **These are a published baseline, not a guarantee** — your machine, your widget count, and your connector mix all move them.

Performance is a feature here in a specific way: this is an app people leave open all day, often on battery, often on a second monitor. **A dashboard that costs 8% CPU at idle gets uninstalled regardless of how good its salience model is.**

---

## Reference hardware

| | Device | Role |
|---|---|---|
| **R1** | Apple M-series laptop — Chrome, Safari, Tauri webview | Desktop high |
| **R2** | 2019 Intel i5, 8 GB, Windows 11 — Edge, Tauri | Desktop floor |
| **R3** | iPhone 12 | Mobile mid |
| **R4** | Pixel 6a | Mobile floor |
| **R5** | Raspberry Pi 5 | Self-hosted relay floor |

Methodology: p95 over 20 runs, cold caches cleared between cold-start runs, 60 widgets across 3 boards with the Tier-A keyless connector set, measured in CI on every release candidate.

---

## Budgets

Enforced in CI. **A budget breach fails the build** — it is not a warning.

| Metric | R1 | R2 | R3 | R4 |
|---|---|---|---|---|
| Cold start → interactive board (cached) | **< 1.1 s** | < 2.2 s | < 1.6 s | < 2.4 s |
| Warm start → board | < 0.4 s | < 0.8 s | < 0.6 s | < 0.9 s |
| Glance hotkey → first paint | **< 180 ms** | < 320 ms | — | — |
| Full engine tick, 60 widgets | < 6 ms | < 14 ms | < 10 ms | < 16 ms |
| Reflow animation | 60 fps, ≤ 1 dropped frame | 60 fps | 60 fps | 60 fps |
| Chronoscope scrub frame, 60 widgets | < 8 ms | < 16 ms | < 12 ms | < 16 ms |
| **Idle CPU** (board open, 60 widgets) | **< 0.4%** | < 1.2% | < 0.8% | < 1.5% |
| Steady-state RSS | < 160 MB | < 220 MB | < 180 MB | < 200 MB |
| Battery, 8 h ambient open | < 4%/h | < 7%/h | — | — |
| Web main bundle (gzip) | **< 180 KB** | — | — | — |
| Web workspace chunk (gzip) | **< 72 KB** | — | — | — |
| Hub Tasks tab (gzip) | **< 120 KB** | — | — | — |
| Hub Notebook tab (gzip) | **< 288 KB** | — | — | — |
| Messenger SDK and crypto loader (gzip) | **< 400,000 B** | — | — | — |
| Messenger page with contacts and chat (gzip) | **< 60 KB** | — | — | — |
| Messenger crypto wasm (gzip) | **< 1.9 MB** | — | — | — |
| Growth of the initial chunks through the messenger (gzip) | **< 1 KB** | — | — | — |
| Per-widget incremental bundle | < 12 KB | — | — | — |
| Desktop installer | < 24 MB | — | — | — |

**Enforcement status.** `perf-budgets.json` carries every row above with an explicit
`enforcement` field. Hardware-independent budgets - the bundle ceilings - are enforced as hard
gates from Phase 1 by `scripts/check-perf-budgets.mjs`. Timing, CPU, memory and battery budgets are
marked `deferred` with the phase and reference hardware that activates them, because a
GitHub-hosted runner is neither R1 nor R4 and a timing assertion there would be flake, not a gate.
`scripts/check-perf-budgets.mjs` fails the build if any row lacks either enforcement or an
activating phase, so **a budget can be deferred but never silently dropped.**

**Web workspace chunk.** The React workspace loads lazily as its own `chunk-WorkspaceApp-*.js`, so
the main-bundle ceiling cannot see it. Its gzip size is gated separately at 72 KB: it is the lazy
React workspace, and L1/L2 tuning and the command palette must stay out of it (their own lazy
chunks), which is where TUNE-03's ~0 KB main-bundle intent actually bites.

The Hub Tasks and Notebook tabs are gated at 120 KB and 288 KB: the lazy chunk plus every chunk it
statically imports that the boot path has not already loaded. Moving code into a shared chunk
therefore cannot hide it. The Notebook's size is mostly its rich-text editor, which downloads only
when that tab opens; the Markdown converter downloads only on export.

**Messenger.** The Matrix SDK, its crypto loader and the wasm download only when someone opens the
messenger. `main` and the workspace chunk together may be at most 1,024 bytes larger than at the
commit in `perf-budgets.json`. Do not raise that base or the limit: move code out of the two chunks
instead. The page `/messages` is measured with everything of the app's own that opens with the chats:
the small part that asks the relay, and the chats themselves, which load only on a device that is
ready. Measure the base again only when work outside the messenger changed the two sizes, and write
the reason beside it.

**Raised 2026-12-23, by the owner's decision.** The workspace chunk went from 60 to 72 KB and the
Notebook from 256 to 288 KB. Both were at 99% of their limits before notebook attachments and notes
from Hub items were added.

---

## Measured results

| Release | Date | Notes |
|---|---|---|
| — | — | *No release yet. First numbers land at M0 exit (Feb 2027).* |

> Results are committed to this file per release **so regressions appear in the diff rather than being discovered by users.**

---

## Rendering strategy

- **SVG below ~300 marks, Canvas 2D above.** Each form declares its own crossover. SVG wins on accessibility, crispness, and hit-testing; Canvas wins on mark count. Heat grids and dense flows are Canvas **with an invisible SVG hit layer** so keyboard focus and screen readers still work.
- **No per-frame React reconciliation for data.** Widget chrome is React; the plot interior is a memoized form tree rendered imperatively. Scrubbing updates plots without re-rendering the component tree.
- **FLIP reflow** — measure, then animate with compositor-only `transform`. Never `top`/`left`. One read pass, one write pass; no layout thrash.
- **Virtualized calm shelf** — shelved widgets render as rows and only materialize a form on expansion.
- **Off-thread everything** — derivation, scoring, damping, solving run in the engine worker. The UI thread receives a layout **diff**.
- **One scheduler.** A single rAF-driven scheduler coordinates every widget's paint. **Sixty independent timers is the number-one way an ambient dashboard becomes a battery drain**; a unified visibility-aware tick is the fix.
- **Visibility-aware throttling** — foreground 30 s → background 300 s → hidden/occluded suspended → ambient fullscreen 60 s. `visibilityState`, desktop window occlusion, and mobile lifecycle all feed one policy.

## Signal motion & interpolation

Live feeds are sparse, irregular, and late. Rendering them naively produces either a jittery line or a lying one.

- **Monotone cubic (PCHIP)** for display between samples — **it cannot overshoot**, so an interpolated curve never implies a value outside the observed range. Plain cubic splines overshoot and invent peaks that did not happen.
- **Gaps are gaps.** A gap beyond 2× the expected cadence breaks the line. **Interpolation never bridges a gap** — the most important rule here. A continuous line across a 14-hour hole in heart-rate data is a fabrication.
- **No dead reckoning on the data layer.** Extrapolation beyond the last observation lives only in the forecast path, requires a provider forecast, and renders with the confidence treatment.
- **Smoothing is disclosed.** A 7-day EMA says so in its label, and the raw series is always in the table view.
- **Late arrivals re-render in place** on `observedAt` without animating — a transaction posting two days late appears on the day it happened, silently.

## Frame-budget guard

A watchdog samples frame time during reflow and scrub. On sustained overrun it degrades in a fixed order, announcing nothing until the last step:

1. Drop reflow trails and stagger
2. Degrade the lowest-salience widgets one rung down the ladder
3. Switch dense forms from SVG to Canvas
4. Increase the tick interval
5. Cap the board at 40 rendered widgets and shelve the rest — **with a visible notice**

**It never degrades the damping stages, and it never silently drops a widget.**

## CI suite

Per release candidate, on R1 and R4: cold and warm start traces · a 60-widget tick benchmark · a 10-minute idle CPU sample · a 1-hour ambient battery proxy · bundle-size assertions with a hard ceiling · a **500-tick reflow soak** checking for dropped frames and memory growth.
