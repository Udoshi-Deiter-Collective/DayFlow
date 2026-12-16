---
phase: 3
slug: the-nine-forms
status: draft
nyquist_compliant: true
wave_0_complete: true
created: 2026-12-16
---

# Phase 3 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | vitest 5.1.2 (unit), Playwright 1.66.0 (visual regression + axe 4.14.1) |
| **Config file** | see RESEARCH.md Validation Architecture — packages/forms gets its own vitest config; Playwright runs in the pinned container from Phase 1 |
| **Quick run command** | `pnpm exec vitest run --project forms` (forms unit) · `pnpm --filter @widgethub/web build` (gallery) |
| **Full suite command** | `pnpm ci` (lint, typecheck, build, unit, visual matrix, axe gallery, perf, palette, boundaries) |
| **Estimated runtime** | ~60 seconds unit; visual matrix longer (pinned container) |

---

## Sampling Rate

- **After every task commit:** Run `pnpm exec vitest run --project forms` + `pnpm typecheck` (forms tasks); `pnpm --filter @widgethub/web build` (gallery tasks)
- **After every plan wave:** Run full suite (unit + typecheck + lint + `pnpm test:bundle`; visual + axe in the pinned container after wave 2/3)
- **Before `/gsd-verify-work`:** Full suite must be green, including visual-regression matrix and axe gallery
- **Max feedback latency:** 120 seconds

---

## Per-Task Verification Map

| Task ID | Plan | Wave | Requirement | Threat Ref | Secure Behavior | Test Type | Automated Command | File Exists | Status |
|---------|------|------|-------------|------------|-----------------|-----------|-------------------|-------------|--------|
| 3-01-01 | 01 | 1 | FORM-03 | T-03-03, T-03-04 | zero non-workspace runtime deps; root tsconfig refs present | typecheck | `pnpm typecheck` | ❌ W0 (scaffold) | ⬜ pending |
| 3-01-02 | 01 | 1 | FORM-02, FORM-03 | T-03-01, T-03-02 | closed FormId union (no pie/donut/dual-axis); comparator required; token-name colors only | unit + typecheck | `pnpm exec vitest run --project forms && pnpm typecheck` | ❌ W0 | ⬜ pending |
| 3-01-03 | 01 | 1 | FORM-04, FORM-05 | T-03-02 | pure ladder + display-state (no Date.now); strict-2x-cadence boundary | unit | `pnpm exec vitest run --project forms` | ❌ W0 | ⬜ pending |
| 3-01-04 | 01 | 1 | FORM-02 | T-03-02 | GritQL comparator backstop scoped to packages/forms/**; meta-test proves it fires | lint + unit | `pnpm lint && pnpm exec vitest run --project forms` | ❌ W0 (plugin + fixture) | ⬜ pending |
| 3-02-01 | 02 | 2 | FORM-01, FORM-05 | T-03-06, T-03-07, T-03-08 | arc-track-not-gray; forecast distinct; stale 60% opacity + chip; no ambient clock | unit | `pnpm exec vitest run --project forms` | ❌ W0 | ⬜ pending |
| 3-02-02 | 02 | 2 | FORM-01 | T-03-06, T-03-08 | flow caps 7+Other, stable entity→slot; status never hue-alone; sequential heat-grid hue | unit | `pnpm exec vitest run --project forms` | ❌ W0 | ⬜ pending |
| 3-02-03 | 02 | 2 | FORM-06 | T-03-05, T-03-07 | lossless twin across all 9 SignalValue kinds; comparator + staleness in words | unit | `pnpm exec vitest run --project forms` | ❌ W0 | ⬜ pending |
| 3-03-01 | 03 | 2 | FORM-01 | T-03-09 | thin React→SVG walker; no dangerouslySetInnerHTML; tokens→var(--wh-*); gallery route dispatch | build + raw-color scan | `pnpm --filter @widgethub/web build && node scripts/scan-raw-colors.mjs` | ❌ W0 (gallery) | ⬜ pending |
| 3-03-02 | 03 | 2 | FORM-01, FORM-06 | T-03-09 | full enumeration (9 SignalValue kinds × 5 states); keyboard flip to semantic lossless table; one h1, labelled sections | build | `pnpm --filter @widgethub/web build` | ❌ W0 | ⬜ pending |
| 3-03-03 | 03 | 2 | FORM-07 | T-03-10, T-03-11, T-03-12 | ?theme= > localStorage > prefers-color-scheme; sentinel DOM byte-identical; additive offline live section | build + typecheck | `pnpm --filter @widgethub/web build && pnpm typecheck` | ❌ W0 | ⬜ pending |
| 3-04-01 | 04 | 3 | A11Y-01 | T-03-16 | CVD feColorMatrix derived from culori (not hand-typed); capture-time only, zero runtime cost | unit | `pnpm exec vitest run` | ❌ W0 (gallery + cvd) | ⬜ pending |
| 3-04-02 | 04 | 3 | FORM-01, FORM-04, FORM-05, FORM-07 | T-03-14, T-03-15 | structured matrix (form×tier×theme + states/CVD on reference tier); named prunings; bundle ceiling held; playwright.config unchanged | visual + bundle | `pnpm test:forms && pnpm test:bundle` | ❌ W0 (matrix harness + baselines) | ⬜ pending |
| 3-04-03 | 04 | 3 | A11Y-01, FORM-06 | T-03-13, T-03-14 | axe zero serious/critical (no suppression); keyboard flip-toggle reachable; container-generated baselines | a11y | `pnpm test:a11y` | ❌ W0 (axe gallery harness) | ⬜ pending |
| 3-05-01 | 05 | 1 | — (DESIGN.md directive) | T-03-18 | narrow, documented raw-color-scan exclusion of apps/web/public/alpha/** only; src stays gated | palette gate | `pnpm validate:palette` | ✅ (scanner exists; exclusion new) | ⬜ pending |
| 3-05-02 | 05 | 1 | — (DESIGN.md directive) | T-03-17, T-03-19 | four-color flat palette; no gradients/shadows/loop; no --wh-*/forms leak into alpha; textContent not innerHTML | palette gate + build | `pnpm validate:palette && pnpm --filter @widgethub/web build` | ✅ (alpha surface exists; restyle new) | ⬜ pending |
| 3-05-03 | 05 | 1 | — (DESIGN.md directive) | T-03-20 | human-verify alpha demo against DESIGN.md; palette gate green | manual (checkpoint:human-verify) + palette gate | `pnpm validate:palette` (automated portion) | ✅ | ⬜ pending |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

> Wave 0 coverage: every `❌ W0` task above depends on infrastructure that this phase creates in the earliest wave that touches that subsystem (packages/forms scaffold + first specs in Plan 01 wave 1; gallery route + harness in Plans 03/04). No task relies on a MISSING test with no creation path — each `<automated>` command's harness is either pre-existing (Playwright `visual`/`a11y` projects, `scan-raw-colors.mjs`, `validate:palette`, `test:bundle`) or created by the wave-1 scaffold (`vitest --project forms`). See Wave 0 Requirements below.

---

## Wave 0 Requirements

- [x] `packages/forms` test scaffolding — `package.json` + `tsconfig.json` + `tsconfig.test.json` + `vitest.config.ts` (project `forms`), wired into root `tsconfig.json` references (Plan 01 Task 1, single-writer). Covers every `vitest run --project forms` command.
- [x] First form-union + comparator specs — `form-ids.test.ts`, `comparator-gate.test.ts` (Plan 01 Task 2) establish the typecheck + unit gate the later form-builder tasks extend.
- [x] GritQL comparator plugin + `biome.json` entry scoped to `packages/forms/**` + broken-fixture meta-test (Plan 01 Task 4). Covers `pnpm lint` for FORM-02.
- [x] Visual-regression matrix harness — `apps/web/e2e/gallery-visual.spec.ts` picked up by the existing Playwright `visual` project (unanchored testMatch), reusing the pinned noble container (Plan 04 Task 2). No `playwright.config.ts` edit.
- [x] axe form-gallery harness — `apps/web/e2e/gallery-a11y.spec.ts` picked up by the existing `a11y` project (Plan 04 Task 3), reusing the Phase-2 AxeBuilder pattern.
- [x] Gallery route surface — `?view=gallery&theme=` dispatch + `FormRenderer`/`FormCard`/`TableTwinView`/`Gallery` (Plan 03) provide the subject the visual/axe harnesses screenshot and scan.
- [x] Container-generated PNG baselines under `apps/web/e2e/__screenshots__/visual/` (Plan 04 Task 3), or the container-bound step recorded in 03-04-SUMMARY if the pinned container is unavailable at execution time.
- [x] Matrix-policy doc `docs/forms-matrix-policy.md` with named pruning rationales (Plan 04 Task 2, D-10).

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| Forecast-vs-measurement distinguishability "at a glance" | FORM-05 | Perceptual judgment beyond pixel assertions | Open form gallery, compare forecast and measured marks in all four themes |
| Alpha demo matches DESIGN.md (palette, typography, components, motion, responsive) | DESIGN.md directive (Plan 05) | Visual/aesthetic conformance beyond automated gates; blocking checkpoint:human-verify | Run `pnpm --filter @widgethub/web preview`, open http://127.0.0.1:4173/ (bare path), verify against DESIGN.md §2/§3/§4/§6/§7 per Plan 05 Task 3 checklist |

---

## Validation Sign-Off

- [x] All tasks have `<automated>` verify or Wave 0 dependencies (all 16 tasks mapped; Plan 05 Task 3 is a human-verify checkpoint with an automated palette-gate portion)
- [x] Sampling continuity: no 3 consecutive tasks without automated verify
- [x] Wave 0 covers all MISSING references
- [x] No watch-mode flags
- [x] Feedback latency < 120s
- [x] `nyquist_compliant: true` set in frontmatter

**Approval:** approved
