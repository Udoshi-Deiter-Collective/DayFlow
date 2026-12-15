# The salience engine

Reference documentation for the mechanism that decides what a board shows and where. Normative source: PRD §7. This document is deliberately public — publishing the model is a trust signal, and a model nobody can inspect is a model nobody should accept arranging their day.

---

## Pipeline

```
Signals ──► [1. Derive]   ──► Metrics
        ──► [2. Baseline] ──► Baselines + robust z-scores
        ──► [3. Score]    ──► Salience per widget      (deterministic, explainable)
        ──► [4. Damp]     ──► Stabilized salience      (hysteresis, budgets, focus lock)
        ──► [5. Solve]    ──► Layout per breakpoint    (constraint solver)
        ──► [6. Narrate]  ──► Brief / anomaly copy     (LLM — optional, never gates)
```

**Stages 1–5 are deterministic and run offline.** Stage 6 is optional, asynchronous, and failure-tolerant. If narration is unavailable the product is fully functional. This separation is what makes "explainable before clever" structurally true rather than aspirational.

The engine is pure — no DOM, no network, no I/O — so it runs identically in a browser worker, a Tauri thread, and a React Native isolate, and is exhaustively testable.

---

## Stage 3 — the score

```
S(w,t) = clamp01(
      wD · Deviation(w,t)
    + wH · Horizon(w,t)
    + wA · Actionability(w,t)
    + wV · Volatility(w,t)
    + wF · Affinity(w)
    + wN · Novelty(w,t)
    − wQ · Quietude(w,t)
)
```

Then user intent overrides:

```
if pinned(w):  S := max(S, PIN_FLOOR[tier])   // a pin guarantees a minimum
if muted(w):   S := min(S, SHELF_CEILING)     // a mute guarantees a maximum
if snoozed(w): S := 0 until snoozeUntil
```

### Components

Each is bounded [0, 1].

| Component | Definition | Why it is in the model |
|---|---|---|
| **Deviation** `D` | `min(1, \|z\| / 3.5)` where `z = (x − median) / (1.4826 · MAD)` against the baseline for the matching cycle segment | **The core insight: unusual beats new.** Robust statistics because personal data is heavy-tailed and a single outlier must not move the reference. |
| **Horizon** `H` | `1 − min(1, timeToEvent / horizonWindow)`; window is per-metric (flight 6 h, bill 5 d, meeting 45 min) | Deadlines are salient in proportion to proximity. Monotone and trivially explainable. |
| **Actionability** `A` | `1.0` resolving action available · `0.4` deep link only · `0` neither | Things you can do something about outrank things you cannot. |
| **Volatility** `V` | Normalized rate of change over the last *k* samples, relative to this metric's own historical rate-of-change distribution | Distinguishes "moving fast" from "sitting at an unusual level." A falling battery at 40% matters more than a stable one at 30%. |
| **Affinity** `F` | EWMA of dwell, taps, expansions, and explicit verdicts; **21-day half-life** | Personalization you never configure. The long half-life is deliberate — attention is noisy day to day. |
| **Novelty** `N` | `1` on a genuinely new state, decaying over 3 ticks | Keeps fresh information from being invisible before it accrues deviation. Short decay prevents novelty-chasing. |
| **Quietude** `Q` | `min(1, hoursSinceLastMeaningfulChange / 72)` | An explicit **negative** term. A widget saying the same thing for three days should recede. Without this, boards calcify. |

### Default weights (v1 global profile)

| Weight | Value | Rationale |
|---|:-:|---|
| `wD` Deviation | **0.30** | The thesis. Largest single term. |
| `wH` Horizon | **0.26** | Nearly co-equal — a near deadline is reliably the right answer. |
| `wA` Actionability | 0.14 | Strong, but must not let a chatty actionable widget dominate. |
| `wV` Volatility | 0.10 | Supporting signal; noisy on sparse metrics. |
| `wF` Affinity | 0.12 | **Deliberately below Deviation** — personalization must not hide the unusual just because you usually ignore that widget. |
| `wN` Novelty | 0.08 | Small by design. |
| `wQ` Quietude | **0.18** | Large, because decay is what keeps the board alive. |

### Tuning governance

Weights are versioned configuration, not code. Every change ships behind a flag, is evaluated against the held-out replay corpus, and **must not regress hero precision**. Per-user adaptation (post-M3) moves weights within **±0.08** of the global profile — bounded so no user's engine can drift into a degenerate state.

### Anti-filter-bubble guard

Affinity may suppress a widget's *routine* appearances but **must not** suppress a genuine anomaly. When `Deviation > 2.5σ` or a T1+ alert is attached, Affinity's negative contribution is floored at zero. A user who normally ignores their bank balance still needs to see it when it is wrong. **This is a required test case, not a guideline.**

---

## Stage 4 — damping

Raw salience is far too jittery to drive a layout. Five mechanisms stabilize it; these are the difference between "self-organizing" and "nauseating."

1. **Focus lock.** No reflow commits while the pointer is inside the board, focus is within it, a scroll happened in the last 400 ms, the app foregrounded under 1.5 s ago, a widget is expanded, or a text input is focused. Pending reflows queue and apply on the next idle window with a non-modal "Board updated" affordance. *Furniture does not move while someone is sitting on it.*
2. **Hysteresis band.** Promotion needs `S > threshold + δ`; demotion needs `S < threshold − δ`; `δ = 0.06`. A widget oscillating around a boundary stays put.
3. **Dwell requirement.** A tier change must hold **2 consecutive ticks**. Tick = 60 s default, 30 s foreground, 300 s background. **Exception: T0-bearing widgets promote immediately** — safety overrides calm.
4. **Move budget.** ≤ 3 position changes per board per hour; ≤ 1 hero change per 15 minutes. Exhaustion defers lower-ranked moves rather than dropping them. T0 promotions are exempt and uncharged.
5. **Stability preferences.** `prefers-reduced-motion` forces cross-fade. An explicit "Keep my layout still" extends dwell to 10 ticks and the budget to 1/hour — a near-static board that still re-sorts overnight. Reachable from the first time the board visibly moves.

---

## Stage 5 — the solver

Greedy bin-packing with constraints, not optimization. Predictability beats optimality.

| Tier | Band | 12-col span | Max | Content obligation |
|---|---|---|:-:|---|
| **Hero** | S ≥ 0.82 | 6 × 2 | 1 | Full form + context + primary action + narrative line |
| **Primary** | 0.58 – 0.82 | 4 × 2 | 4 | Form + comparator + action |
| **Standard** | 0.34 – 0.58 | 3 × 2 | 8 | Form + comparator |
| **Compact** | 0.16 – 0.34 | 2 × 1 | 12 | Value + delta + sparkline |
| **Shelved** | < 0.16 | calm shelf | ∞ | Label + value |

**Hard constraints**

- **C1** Exactly one Hero, always. A board with max S = 0.4 still promotes its top widget. *An empty hero slot is a bug.*
- **C2** DOM and accessibility order **equal salience order**, independent of visual position.
- **C3** No orphan rows — the solver may downsize one tier to close a gap, never upsize.
- **C4** Pinned widgets hold exact coordinates; the solver packs around them.
- **C5** Clustered widgets stay adjacent and promote or demote as a unit.
- **C6** A form that cannot render legibly at its assigned tier **degrades down the ladder** rather than rendering illegibly.

**Breakpoints** — 12-col ≥ 1280 px · 8-col 768–1279 · 4-col 480–767 · 2-col < 480 · 1-col for OS widgets. The solver runs per breakpoint **from the same ordering**, so priority is identical across devices while packing differs. This is why the board feels like the same object on a phone and a desktop: *the thing at the top is the same thing.*

---

## Cold start

| Day | Engine | UI |
|---|---|---|
| 0 | Template layout from chosen life areas; Horizon + Actionability only | Fully populated from keyless public data. **Never an empty board.** |
| 1–6 | Deviation disabled, `wD` redistributed to `wH`/`wA`; Quietude disabled | "Learning your pattern" chip; absolute values |
| 7–13 | Deviation enabled at `0.5 · wD` for metrics with ≥ 7 in-segment observations | First anomaly cards; Brief available |
| 14+ | Full model | Full behavior; "Adjust what matters" surfaces once |

**Normative:** a comparator from fewer than 7 in-segment observations is labeled provisional and **must not fire an alert above T2**. Firing a critical alert off a two-day baseline is how a product teaches a user to ignore it.

---

## Explainability

Every widget renders its score decomposition on demand — from the **real decomposition**, never from the LLM. If the overlay and the engine can disagree, the overlay is worthless.

> **Why is this at the top?**
> · Your spending in Dining is **2.4× your usual Tuesday** (biggest factor)
> · The month's budget window closes in **4 days**
> · You opened this widget 6 times in the last 2 weeks
> *Based on 61 days of your own data.* `[Adjust] [Mute] [Pin]`

Hold `?` for the board-wide overlay: rank, score, dominant term, and a 5-segment decomposition bar per widget.

---

## Performance budget

| Operation | Budget (p95, mid-tier 2023 Android) |
|---|---|
| Full score pass, 60 widgets | < 8 ms |
| Layout solve, 60 widgets, 1 breakpoint | < 4 ms |
| Baseline recompute, 1 metric, 90 days | < 15 ms |
| Full tick (score + damp + solve + commit) | **< 16 ms — one frame** |
| Background tick CPU | < 0.4% average over 24 h idle |

**On overrun the engine increases the tick interval; it never skips damping.** Dropping damping to save time produces exactly the jitter damping exists to prevent.

---

## Testing

Property-based tests per component, ≥ 95% branch coverage, a **cross-platform golden-layout test** asserting byte-identical output for identical input, and the **replay corpus** — consented, anonymized, multi-month signal histories with human-labeled "what should have been at the top" annotations.

**The corpus is the only way to change weights safely.** Without it, tuning is guesswork validated by vibes and the engine regresses silently. See [`TESTING.md`](TESTING.md).
