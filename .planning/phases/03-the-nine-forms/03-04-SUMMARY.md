---
phase: 03-the-nine-forms
plan: 04
subsystem: testing
tags: [playwright, visual-regression, axe, a11y, cvd, culori, feColorMatrix, wcag22, screenshots, color-contrast]

# Dependency graph
requires:
  - phase: 03-the-nine-forms
    plan: 02
    provides: "the ten form builders + tableTwin whose rendered SVG + lossless twin the matrix screenshots and the a11y spec flips to"
  - phase: 03-the-nine-forms
    plan: 03
    provides: "the ?view=gallery route, per-specimen data-testids (specimen-/flip-), the flip-toggle markup, the four-theme switcher, and the deterministic FIXED_NOW_MS fixtures the matrix captures"
  - phase: 01-foundation-build-gates
    provides: "culori CVD wrappers (packages/tokens/src/validator/color.ts), the visual/a11y Playwright projects + pinned container, the 180 KB perf ceiling, the Lumen token roles"
provides:
  - "The structured forms visual-regression matrix (D-10): form×tier×theme core grid + data-state/CVD on a reference tier + one reduced-motion tripwire, 229 container-generated baselines"
  - "Capture-time CVD feColorMatrix (D-11) derived from culori — cvd-filter.ts exporting cvdFilterMatrix + CVD_TYPES, zero product-runtime cost"
  - "axe gate over the gallery at all four themes (A11Y-01) with keyboard flip-toggle reachability proof (FORM-06/D-07)"
  - "docs/forms-matrix-policy.md — the named-rationale-per-pruning matrix policy + expected baseline count tripwire"
  - "Two AA contrast fixes to the gallery chrome (nav link, shortcut hint) that bring it to parity with the inspector"
affects: [05-salience-placement, 08-widget-sdk-manifest]

# Tech tracking
tech-stack:
  added: []  # no new runtime deps; culori (already a devDependency) is used spec-side only, never shipped
  patterns:
    - "Capture-time-only visual mutation: the CVD feColorMatrix is injected by the e2e spec onto the gallery root, screenshotted, then removed — nothing CVD-related is in any app/ runtime path (D-11 zero product cost)"
    - "Matrix recovery over hand-typed matrices: the dichromat transform is recovered by sampling culori's filterDeficiency*(1) over the sRGB basis vectors, so the capture filter is byte-identical to the numeric palette gate's model"
    - "Structured matrix pruning with a named written rationale per cut (docs/forms-matrix-policy.md), the same discipline as palette exemptions; an expected-count tripwire catches combinatorial regression"
    - "Element-screenshot per specimen (not full-page) keyed by the Plan-03 data-testids, so a single specimen regression is isolated to one baseline"
    - "New e2e specs ride the existing unanchored testMatch regexes — zero edits to the shared single-writer playwright.config.ts"

key-files:
  created:
    - apps/web/src/gallery/cvd-filter.ts
    - apps/web/src/gallery/cvd-filter.test.ts
    - apps/web/e2e/gallery-visual.spec.ts
    - apps/web/e2e/gallery-a11y.spec.ts
    - docs/forms-matrix-policy.md
    - apps/web/e2e/__screenshots__/visual/gallery-*.png   # 229 container-generated baselines
  modified:
    - apps/web/src/gallery/gallery.css   # two Rule-1 AA contrast fixes (nav link, shortcut hint)

key-decisions:
  - "Recovered the CVD matrices from culori by basis-vector sampling rather than hand-typing, guaranteeing the capture filter matches the Phase-1 numeric palette gate's exact dichromat model"
  - "The capture filter MUST set color-interpolation-filters=sRGB: culori's dichromat map is additive in gamma-encoded sRGB (verified), NOT linear-light, so the SVG filter default (linearRGB) would diverge from the numeric gate"
  - "Reference tier = standard (mid-ladder, every mark present and legible); tier-independent dimensions (data states, CVD) are captured there and only there per D-10"
  - "Reduced-motion is pruned to a single tripwire baseline because the forms are static SVG with no motion — the lone capture makes any future form-motion obligation visible rather than silently unenforced"
  - "Expected baseline count = 229 is documented in the policy as the combinatorial-explosion tripwire (Pitfall 3): a count delta signals either lost coverage or crept-back explosion"
  - "Fixed two real AA contrast defects (never suppressed, T-03-13): gallery nav link and shortcut hint switched off mark-ramp/muted roles to --df-ink-secondary, matching the inspector's axe-clean pattern"

patterns-established:
  - "feColorMatrix CVD capture: inject <filter id=df-cvd color-interpolation-filters=sRGB><feColorMatrix type=matrix values=…> on the gallery root at screenshot time, capture, then clear — the reusable capture-time-CVD pattern for any future visual surface"
  - "docs/<subject>-matrix-policy.md: a matrix-policy doc with a named rationale per pruning + an expected-count tripwire is the contract a structured visual matrix is held to"

requirements-completed: [FORM-01, FORM-04, FORM-05, FORM-07, A11Y-01]

# Metrics
duration: 15min
completed: 2026-12-16
---

# Phase 3 Plan 04: Nine-Forms Visual-Regression Matrix, CVD Capture & axe Gate Summary

**Gated the nine forms with a structured 229-baseline visual-regression matrix (form×tier×theme core grid + data-states/CVD on a reference tier + a reduced-motion tripwire, each pruning carrying a named written rationale), a capture-time CVD `feColorMatrix` recovered byte-for-byte from culori's dichromat model (zero product-runtime cost), and an axe gate over `?view=gallery` at all four themes with a keyboard flip-to-twin reachability proof — all baselines generated and verified green inside the pinned `playwright:v1.66.0-noble` container, `playwright.config.ts` untouched.**

## Performance

- **Duration:** ~15 min
- **Started:** 2026-12-16T08:13:11Z
- **Completed:** 2026-12-16T08:27:54Z
- **Tasks:** 3 of 3
- **Files:** 236 (6 created incl. 229 baseline PNGs, 1 modified)

## Accomplishments

- **D-11 — capture-time CVD filter recovered from culori.** `cvd-filter.ts` exports `CVD_TYPES` (protanopia/deuteranopia/tritanopia) and `cvdFilterMatrix(type)`, which recovers the exact Brettel/Viénot dichromat 3×3 transform culori applies by sampling `filterDeficiency*(1)` over the sRGB basis vectors and emits the 20-value `feColorMatrix` string. It is imported ONLY by the visual spec — culori stays a devDependency, verified absent from the shipped bundle (zero product-runtime cost). A unit test applies the recovered matrix by hand and asserts it equals culori's own simulation to 1e-6, so a hand-retyped matrix that drifted would fail.
- **The gamma-space finding (load-bearing).** culori's dichromat map is a linear transform in GAMMA-encoded sRGB, not linear-light (probed: additive in sRGB, non-additive in linear-light). Because an SVG filter primitive's default `color-interpolation-filters` is `linearRGB`, the injecting spec sets `color-interpolation-filters="sRGB"` so the capture matches the numeric palette gate exactly.
- **D-10 — structured matrix + policy doc.** `docs/forms-matrix-policy.md` documents the fully-crossed core grid (form×tier×theme, 200 baselines — the FORM-01/FORM-04 gate, no pruning) and every pruning with a named rationale: data-states and CVD on the `standard` reference tier (both tier-independent), reduced-motion as one tripwire (the forms have no motion). It states the expected total — **229** — as the combinatorial-explosion tripwire.
- **A11Y-01 — axe over the gallery + FORM-06 keyboard proof.** `gallery-a11y.spec.ts` scans `?view=gallery` at all four themes for zero serious/critical violations with the full WCAG 2.2 tag set, no rules disabled and no contrast check excluded (T-03-13); checks one h1 and no skipped heading levels; and proves the flip toggle is keyboard-reachable (focus → Enter opens the lossless `<table>` twin, Space flips back, `f` shortcut) for both a quantitative (stat-tile) and an event-based (horizon-strip) form (D-07).
- **Container-generated baselines.** All 229 gallery PNGs were generated INSIDE `mcr.microsoft.com/playwright:v1.66.0-noble` and re-verified green there with `CI=true` (so no host sub-pixel font drift — T-03-14). `pnpm test:forms` = 241 passed (229 gallery + 12 pre-existing token-sheet), `pnpm test:a11y` = 19 passed.

## Task Commits

1. **Task 1: Capture-time CVD feColorMatrix derived from culori (D-11)** — `6c48681` (feat)
2. **Task 2: Structured visual-regression matrix + matrix-policy doc (D-10)** — `d0ace41` (feat)
3. **Task 3: axe gallery gate + keyboard flip reachability + container baselines (A11Y-01, FORM-06)** — `589cdef` (feat)

## Files Created/Modified

- `apps/web/src/gallery/cvd-filter.ts` — recovers culori's dichromat 3×3 transform via basis-vector sampling → 20-value feColorMatrix string (spec-only, zero runtime cost)
- `apps/web/src/gallery/cvd-filter.test.ts` — asserts 20-number shape, identity alpha + zero offsets, and a 1e-6 match against culori's own simulation (11 tests)
- `apps/web/e2e/gallery-visual.spec.ts` — the matrix: 200 core-grid + 16 data-state + 12 CVD + 1 reduced-motion captures over the gallery route, CVD injected on an sRGB-interpolation filter
- `apps/web/e2e/gallery-a11y.spec.ts` — axe (4 themes) + heading structure + keyboard flip-toggle twin reachability (quantitative + event-based)
- `docs/forms-matrix-policy.md` — core grid + named rationale per pruning + expected-count (229) tripwire + container-generation note
- `apps/web/e2e/__screenshots__/visual/gallery-*.png` — 229 container-generated baselines
- `apps/web/src/gallery/gallery.css` — two Rule-1 AA contrast fixes (nav link, shortcut hint) → `--df-ink-secondary`

## Decisions Made

- **CVD matrices recovered, not hand-typed** — guarantees the capture filter is the same model as the Phase-1 numeric OKLab gate (dual coverage, T-03-16); a drift between the two is impossible by construction.
- **sRGB color-interpolation on the filter** — the non-obvious correctness detail; without it the capture would silently diverge from culori.
- **Reference tier = `standard`, reduced-motion pruned to one tripwire** — per the D-10 rationale that these dimensions are tier/motion-independent for static SVG forms.
- **229 as the published tripwire** — a count delta is the cheap, visible signal of either lost coverage or combinatorial creep.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Gallery nav link failed AA color-contrast (surfaced by the new axe gate)**
- **Found during:** Task 3 (first a11y run)
- **Issue:** `.gallery-nav a` used `--df-seq-blue-500` (a sequential-ramp mark color, tuned for data fills, not text). Measured 4.46:1 on carbon-dark — below the 4.5:1 AA floor. A real contrast defect introduced by Plan 03's gallery chrome; T-03-13 requires reconciling it, never suppressing.
- **Fix:** Switched the link text to `--df-ink-secondary`, which clears 4.5:1 on all four themes (7.1–10.9) and matches the inspector's proven, axe-clean `.inspector-nav a` pattern.
- **Files modified:** `apps/web/src/gallery/gallery.css`
- **Verification:** axe zero serious/critical on all four themes after the fix; palette validator still exits 0.
- **Committed in:** `589cdef` (Task 3 commit)

**2. [Rule 1 - Bug] Shortcut-hint (+ placeholder stage) text failed AA color-contrast**
- **Found during:** Task 3 (second a11y run, once the nav-link failure cleared and the next finding surfaced)
- **Issue:** `.gallery-card__shortcut` ("press f to flip") used `--df-ink-muted` at 11px — 3.24:1 on paper-light, below AA for normal text. `--df-ink-muted` is a deliberately sub-AA role. The placeholder-stage text used the same role.
- **Fix:** Switched both to `--df-ink-secondary` (clears 4.5:1 on all four themes). The hint carries real information (the keyboard shortcut), so it must meet the text floor.
- **Files modified:** `apps/web/src/gallery/gallery.css`
- **Verification:** axe zero serious/critical on all four themes; the shortcut remains visually subordinate.
- **Committed in:** `589cdef` (Task 3 commit)

---

**Total deviations:** 2 auto-fixed (both Rule 1 — real AA contrast defects in the Plan-03 gallery chrome, surfaced by this plan's axe gate).
**Impact on plan:** Both fixes are correctness requirements for A11Y-01 and were the intended function of the gate (find and fix real contrast defects, never suppress — T-03-13). No scope creep; the gallery is now at a11y parity with the inspector.

## Issues Encountered

- **culori's filter color space.** The obvious assumption — that the dichromat map is linear-light — is wrong. A quick additivity probe showed culori's map is linear only in gamma sRGB, which is why the injecting filter carries `color-interpolation-filters="sRGB"`. Verified by a 1e-6 cross-check in the unit test.
- **Container toolchain.** The pinned `playwright:v1.66.0-noble` image has node 26 + npm 11 but no corepack/pnpm on PATH; installed `pnpm@10.28.2` via `npm install -g` inside the container, then ran install/build/snapshot. Baselines were chowned back to the user after the root-owned docker write.
- **Transient inspector OPFS flake.** The pre-existing `a11y.spec.ts` inspector/OPFS test failed once on first boot (network-dependent worker warm-up) then passed on re-run; it is not touched by this plan and is green in the container run.

## Container baseline generation (for CI parity / re-generation)

Baselines are container-bound (host font rendering drifts — T-03-14). To regenerate from the worktree:

```sh
docker run --rm --ipc=host -e CI=true -v "$PWD":/work -w /work \
  mcr.microsoft.com/playwright:v1.66.0-noble \
  sh -c "npm install -g pnpm@10.28.2 && pnpm install --frozen-lockfile && pnpm build && \
         pnpm exec playwright test --project=visual gallery-visual --update-snapshots"
```

Verify (no `--update-snapshots`): `pnpm test:forms` → 241 passed; `pnpm test:a11y` → 19 passed; both green in the container on this plan's commits.

## Measured headroom

- **Main web entry:** 151,748 B gzip vs the 184,320 B (180 KB) ceiling → **32,572 B / 17.7 % headroom** with the full forms package + gallery present. `pnpm test:bundle` and `pnpm test:perf` both exit 0.

## Known Stubs

None introduced by this plan. The `.gallery-card--placeholder` CSS block touched in the Rule-1 fix is a documented Plan-03 cross-worktree seam; post-merge all ten builders are wired, so no placeholder specimen renders. No new stubs, no placeholder data flowing to the UI, no TODO/FIXME in any file this plan created or modified.

## Threat Flags

None. No new network endpoint, auth path, file access, or schema change. The capture-time CVD filter is a transient DOM mutation inside the test only (threat-register T-03-13..16 all mitigated/accepted as planned): no axe suppression, container-generated baselines, `playwright.config.ts` unchanged, and the numeric OKLab palette gate remains the authoritative CVD check.

## Next Phase Readiness

- The nine forms now have a complete enforcement layer: FORM-01/04/05/07 pixel-gated by the matrix, A11Y-01 by the axe gate, CVD by both the numeric palette gate and the capture filter. Phase 5 (salience/placement) can render forms into board slots knowing every form×tier×theme is visually locked.
- The matrix-policy + expected-count tripwire pattern is reusable for the board-level visual regression Phase 5 will need.

## Self-Check: PASSED

All 5 created source/doc files + the SUMMARY verified present on disk; all 229 gallery baseline PNGs present; all 3 task commits (`6c48681`, `d0ace41`, `589cdef`) verified in git history.

---
*Phase: 03-the-nine-forms*
*Completed: 2026-12-16*
