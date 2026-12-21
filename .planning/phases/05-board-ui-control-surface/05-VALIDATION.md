---
phase: 5
slug: board-ui-control-surface
status: complete
nyquist_compliant: true
wave_0_complete: true
created: 2026-12-20
completed: 2026-12-21
---

# Phase 5 — Validation Strategy

> Per-phase validation contract verified across Waves 1–14. Source: `05-RESEARCH.md` § Validation Architecture.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | vitest 5.1.2 (projects `packages/*`, `apps/*`); Playwright 1.66.0 (`visual`, `a11y` projects) |
| **Config file** | `vitest.config.ts` (root), `apps/web/vitest.config.ts`, `playwright.config.ts` (`a11y` matches `/a11y\.spec\.ts/`, webServer `vite preview` :4173) |
| **Quick run command** | `pnpm exec vitest run --project web --project core --project ui && pnpm typecheck` |
| **Full suite command** | `pnpm typecheck && pnpm test && pnpm test:core:coverage && pnpm build && (cd apps/web && npx vite build) && pnpm test:perf && pnpm test:bundle && pnpm check:actions && pnpm validate:palette && pnpm tokens:check && pnpm boundaries && pnpm boundaries:core-purity && pnpm exec playwright test --project=a11y` |
| **Estimated runtime** | quick ~15 s; full ~2.5 min |

---

## Sampling Rate

- **After every task commit:** Run the quick run command
- **After every plan wave:** Run the full suite command (including `npx vite build`, which is stricter than tsc)
- **Before `/gsd-verify-work`:** Full suite must be green, plus a human-verify pass against live endpoints
- **Max feedback latency:** 120 seconds

---

## Requirement → Test Map

| Req ID | Behavior | Test Type | Automated Command | File Exists? |
|--------|----------|-----------|-------------------|--------------|
| BOARD-01 | Grid renders `byBreakpoint` for 12/8/4/2/1 at container widths; tiers → spans | unit (`gridLayout.test.ts`) + e2e (viewport sweep 1440/900/500/360) | `pnpm exec vitest run apps/web/src/workspace/board/ && pnpm exec playwright test --project=a11y apps/web/e2e/workspace-grid.a11y.spec.ts` | ✅ |
| BOARD-02 | DOM order of cards and orbit nodes === `snapshot.order` in both views; first node is hero | e2e | `pnpm exec playwright test --project=a11y apps/web/e2e/workspace-grid.a11y.spec.ts apps/web/e2e/workspace-orbit.a11y.spec.ts` | ✅ |
| BOARD-03 | Why names top terms, offsets, mutes, recipes; matches decomposition; `overrideApplied` explained | unit (`packages/ui/src/why/describePlacement.test.ts`) + e2e (`workspace-why`, `workspace-spread`) | `pnpm exec vitest run packages/ui/src/why/ && pnpm exec playwright test --project=a11y apps/web/e2e/workspace-why.a11y.spec.ts apps/web/e2e/workspace-spread.a11y.spec.ts` | ✅ |
| BOARD-04 | Hold `?` shows rank·score·term badges on every widget in both views; release hides; `W` latches; SR descriptions | unit (`packages/ui/src/why/overlay.test.ts`) + e2e | `pnpm exec vitest run packages/ui/src/why/overlay.test.ts && pnpm exec playwright test --project=a11y apps/web/e2e/workspace-why.a11y.spec.ts` | ✅ |
| BOARD-05 | Pin/mute/snooze/shelve each produce a reasoned toast; Undo within 30 s restores (incl. stacked toasts); History lists and reverts | unit (`packages/store/src/repo/board.test.ts`) + e2e | `pnpm exec vitest run packages/store/src/repo/ && pnpm exec playwright test --project=a11y apps/web/e2e/workspace-overrides.a11y.spec.ts apps/web/e2e/workspace-shelf.a11y.spec.ts apps/web/e2e/workspace-studio.a11y.spec.ts` | ✅ |
| BOARD-06 | Muted/snoozed/shelved/paused appear in the shelf; header chip count == shelf size; zero Watches unaccounted (`ranked + shelved + outside-scenario == total`) | unit (`apps/web/src/workspace/board/CalmShelf.test.ts`) + e2e | `pnpm exec vitest run apps/web/src/workspace/board/CalmShelf.test.ts && pnpm exec playwright test --project=a11y apps/web/e2e/workspace-shelf.a11y.spec.ts apps/web/e2e/workspace-engine.a11y.spec.ts` | ✅ |
| BOARD-07 | ⌘K lists every `ALL_ACTIONS` entry and executes each; no unregistered `data-action`; no direct mutator calls | tsc (`satisfies`), script, e2e | `pnpm typecheck && pnpm check:actions && pnpm exec playwright test --project=a11y apps/web/e2e/workspace-palette.a11y.spec.ts` | ✅ |
| BOARD-08 | `reducedMotion:'reduce'` freezes ambient motion; Keep-still → worker uses dwell 10 + budget 1/h; no infinite animations outside ADR-0014 allow-list | unit (`packages/core/src/engine/tick.test.ts`, `motionFreeze.test.ts`) + e2e | `pnpm exec vitest run packages/core/src/engine/tick.test.ts apps/web/src/workspace/orbit/motionFreeze.test.ts && pnpm exec playwright test --project=a11y apps/web/e2e/workspace-orbit.a11y.spec.ts apps/web/e2e/workspace-calm.a11y.spec.ts` | ✅ |
| BOARD-09 | First tick with a diff shows narration with `[Why?]` + `[Keep it still]` once; never again after dismiss/reload; later reorders show chip with Undo | e2e (`page.clock`) | `pnpm exec playwright test --project=a11y apps/web/e2e/workspace-calm.a11y.spec.ts` | ✅ |
| A11Y-02 | Every registry action reachable by keyboard; Tab order follows salience; at root font-size 200% and 640×800 viewport: zero horizontal scroll, all controls visible/operable, axe clean | e2e | `pnpm exec playwright test --project=a11y apps/web/e2e/workspace-zoom.a11y.spec.ts` | ✅ |
| TUNE-03 | L0 popover controls change core profile (ledger entry each); Drawer/Studio lazy; Simple/Advanced switch writes no ledger; legacy `::` codes import; chunk markers isolated | unit (`describe.test.ts`, `tuningCodec.test.ts`) + e2e + bundle | `pnpm test:core:coverage && pnpm exec playwright test --project=a11y apps/web/e2e/workspace-tune.a11y.spec.ts apps/web/e2e/workspace-studio.a11y.spec.ts && pnpm test:bundle && pnpm test:perf` | ✅ |
| TUNE-04 | `P` masks values in SVG text, aria-label, twins, Why, palette, orbit nodes, Market pulse, ticker and toasts; zero unmasked curtained values in DOM or a11y tree | unit (`packages/ui/src/privacy/redact.test.ts`) + e2e | `pnpm exec vitest run packages/ui/src/privacy/redact.test.ts && pnpm exec playwright test --project=a11y apps/web/e2e/workspace-privacy.a11y.spec.ts` | ✅ |
| M0 exit (D-07/D-28) | Spreads render real device-direct forms + lossless twins + provenance from store data | e2e | `pnpm exec playwright test --project=a11y apps/web/e2e/workspace-spread.a11y.spec.ts` | ✅ |
| Engine wiring | Worker protocol round-trip; projection keeps sync contract; cold start never blank; multi-tab single owner + follower promotion + reload persistence | unit (`apps/web/src/workspace/engine/*.test.ts`) + e2e | `pnpm exec vitest run apps/web/src/workspace/engine/ && pnpm exec playwright test --project=a11y apps/web/e2e/workspace-engine.a11y.spec.ts apps/web/e2e/workspace-multitab.a11y.spec.ts apps/web/e2e/workspace-reload-store.a11y.spec.ts` | ✅ |
| Regression | 5.1 shipped behaviour (Tune Simple/Advanced, presets, P, T, scenarios, Glance, canonical cutover routes) on the workspace | e2e | `pnpm exec playwright test --project=a11y apps/web/e2e/workspace-regression.a11y.spec.ts apps/web/e2e/workspace-cutover.a11y.spec.ts` | ✅ |

---

## Wave 0 Requirements

- [x] Core fixes + tests: WR-01 board-level hero change; order/position damping; `applyMoveBudget` takes `moveBudgetPerHour`; `TickInputs.intentIds`; WR-02 `WidgetScore.overrideApplied`; `templateRank` tiebreak; golden regeneration (`core/src/engine/__golden__/layout-60.json`)
- [x] `packages/core/src/tuning/describe.ts` + tests (`describeTuningProfile`, ≥ 95% gate)
- [x] `packages/core/src/salience/watch-inputs.ts` + property tests (bounds, MAD floor, provisional n < 7)
- [x] `STREAM_KEYS.feedStory` + `packages/connectors/src/news-desk/` with the certification fixture matrix (401/403/429/5xx/malformed/empty/skew)
- [x] `packages/store/src/schema/v4.ts` + migration + rollback test
- [x] `packages/ui` scaffold + `vitest.config.ts` (node env)
- [x] `apps/web/e2e/fixtures/` route helpers (news, connectors) + `page.clock` helper; ported 5.1 regression assertions to `workspace-regression.a11y.spec.ts`
- [x] `scripts/check-orphaned-actions.mjs` + root `check:actions` + CI job `orphaned-actions` + `docs/TESTING.md` row
- [x] `perf-budgets.json` + `docs/PERFORMANCE.md` row `web-workspace-chunk-gzip`; `check-bundle-composition.mjs` lazy-marker assertion
- [x] ADR-0014 + `DESIGN.md` annotation

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| Live-endpoint board (Open-Meteo, NASA RSS, holidays, `/alpha/news`) ranks sensibly and the Day-0 hero is intentional | M0 exit / D-28 / D-33 | CI stubs every network source; live data quality can't be asserted | Fresh profile on https://www.dayflow.my/ as a guest: confirm Overview renders, the hero matches the template order, and Why text reads plainly |
| Eleven-second read and calm feel of reflow narration and the Keep-still toggle | BOARD-08 / BOARD-09 | Subjective UX judgement | Watch two ticks with the tab focused and unfocused; confirm no movement under focus lock |

---

## Validation Sign-Off

- [x] All tasks have `<automated>` verify or Wave 0 dependencies
- [x] Sampling continuity: no 3 consecutive tasks without automated verify
- [x] Wave 0 covers all MISSING references
- [x] No watch-mode flags
- [x] Feedback latency < 120 s
- [x] `nyquist_compliant: true` set in frontmatter

**Approval:** automated gates 100% green (`2026-12-21`); awaiting final human sign-off on live `https://www.dayflow.my/` (Plan 05-27 Task 3 checkpoint)
