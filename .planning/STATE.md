---
gsd_state_version: 1.0
milestone: v1.0
milestone_name: milestone
status: active
stopped_at: Phase 5.1 COMPLETE (2026-12-20). Wave 8A production cutover live on `/` (React 19 + Vite 8 SPA default with unified `DAYFLOW_LEGACY_ALPHA=1` rollback across web + relay, guest telemetry privacy fix, strict canonical routing & callback scrubbing, 52/52 Playwright a11y/cutover tests, 120/120 web + 54/54 relay unit tests, 49.1% main bundle ceiling). Phase 5 salience engine convergence is now unblocked.
last_updated: "2026-12-20T20:32:00.000Z"
last_activity: 2026-12-20
progress:
  total_phases: 9
  completed_phases: 5
  total_plans: 46
  completed_plans: 40
  percent: 87
---

# Project State

## Project Reference

See: .planning/PROJECT.md (updated 2026-12-14)

**Core value:** A user opens DayFlow, looks at it for eleven seconds, learns something they did not know, closes it, and does not feel they missed anything — operationalized as hero-widget precision ≥ 0.70.
**Current focus:** Phase 05.1 COMPLETE — ready to resume Phase 5 (`@dayflow/core` salience engine convergence into `BoardEnginePort`)

## Current Position

Phase: 05.1 COMPLETE (Waves 0–8A shipped & deployed on `/`; evidence-gated Alpha deletion tracked as post-soak 8B)
Plan: 05.1-08 complete (Wave 8A Production Cutover, guest telemetry privacy fix, Relay landing switch, 52/52 Playwright E2E/a11y green). Next: Phase 5 salience engine wiring (`BoardEnginePort` -> `@dayflow/core`).
Status: Phases 3 and 4 verified as passed (2026-12-16). Phase 5.1 inserted 2026-12-20 to migrate vanilla Alpha into React 19 + Vite (`apps/web/src/workspace/`) with engine-stubbable ranking props/store and `orbit-a11y.spec.ts` regression gating before completing Phase 5 SC1–SC5 engine wiring.
Last activity: 2026-12-20

Progress: [████████░░] 82%

## Performance Metrics

**Velocity:**

- Total plans completed: 32
- Average duration: —
- Total execution time: 0.0 hours

**By Phase:**

| Phase | Plans | Total | Avg/Plan |
|-------|-------|-------|----------|
| 01 | 6 | - | - |
| 02 | 5 | - | - |
| 04 | 8 | - | - |
| 03 | 13 | - | - |

**Recent Trend:**

- Last 5 plans: —
- Trend: —

*Updated after each plan completion*
| Phase 03 P06 | 11 | 2 tasks | 11 files |
| Phase 03 P07 | 8m | 2 tasks | 10 files |
| Phase 03 P08 | 15m | 2 tasks | 60 files |
| Phase 03 P10 | 4 min | 1 tasks | 4 files |
| Phase 03 P12 | 2m | 1 tasks | 17 files |

## Accumulated Context

### Decisions

Decisions are logged in PROJECT.md Key Decisions table.
Recent decisions affecting current work:

- [Init]: GSD milestone 1 = PRD M0+M1 (web alpha) — smallest scope that can validate or kill the deviation-ranked-board thesis
- [Init]: PRD §13 stack and the 10 ADRs are *consumed*, not re-derived; deviating from an ADR requires a new ADR
- [Init]: Youth-media + fintech research mandate resolved — Instagram/Facebook/Snapchat out (no personal-account read API exists), YouTube/TikTok to Tier B for M2, self-custody + keyless crypto + Gemini BYO-key in for v1
- [Roadmap]: Accessibility distributed across phases (A11Y-01→P3, 02→P5, 03→P6, 04→P8) rather than a terminal a11y phase — WCAG 2.2 AA is a from-the-start constraint
- [Roadmap]: Instrumentation placed at Phase 6 of 8, not last, because the replay corpus is calendar-gated
- [Tuning 2026-12-16]: Folded `docs/antigravity/USER-TUNING-AND-AI-ADAPTATION-PLAN.md` into v1 (`TUNE-01..06` across Phases 4/5/6/8; Loop 2 AI tuner + OS triggers/synth deferred to M2/M3). Behavior & engine tuning only — all antigravity colors/fonts/glows/blurs discarded; `DESIGN.md` and Lumen ethos retained. Pre-seeded `.planning/phases/04-salience-engine/04-CONTEXT.md`.
- [Phase 03]: [03-06] Fix arc-meter track/fill collision on the FILL (new seqFillForArc, floored at ramp index 1), not on seqStep — seqStep is shared with heat grid and bullet bands and stays untouched
- [Phase 03]: [03-06] Right-edge SVG text (bullet value, status-list value/action) uses anchor:'end' at the box edge via a new TextNode.anchor field; flow box height derives from the legend-segment stack instead of a fixed 96 (CR-01)
- [Phase 03]: [03-07] WR-03/D-08 closed by pointing FormCard/LivePreview at TWIN_PROJECTORS (the unit-tested lossless tableTwin) and DELETING twin-fallback.ts — divergence removed at the root
- [Phase 03]: [03-07] DisplayState.confidence is a REQUIRED field (WR-02): the real injected 0..1 confidence is always carried so the a11y twin never fabricates 99%
- [Phase 03]: [03-08] Regenerated 60 of 229 gallery baselines in the CI-pinned playwright:v1.66.0-noble container so they encode the Plan-06/07 corrected renders (bullet/status-list/flow x 5 tiers x 4 themes); the FORM-01 visual gate now protects honest renders, not the '420'->'42' corruption
- [Phase 03]: [03-08] FORM-06 re-verified: test:a11y green on the new TWIN_PROJECTORS lossless-twin path (zero serious/critical axe); no a11y assertion edit needed since the spec checks keyboard/ARIA structure, not twin prose; human-verify checkpoint approved by user
- [Phase 03]: [03-09 HALT 2026-12-16] Container regen at HEAD proved hero fontSize fix 0f60210 INERT: React renders fontSize={} as an SVG presentation attribute, which loses the CSS cascade to gallery.css:179 `.df-form-text--value { font-size: 18px }` — 0/30 hero PNGs changed (sha256-proven). FormRenderer.test.ts string-matches markup and cannot catch cascade defeats (false green). Arc-meter fix 5c6d0e9 CONFIRMED good (30/30 changed; PNGs reverted pending joint re-capture with hero). Round-3 fix: inline style={{fontSize}} (or scoped CSS) + a rendered-size regression test, then re-run the 03-09 procedure. Full addendum in 03-VERIFICATION.md.
- [Phase 03]: [03-10] Hero cascade fixed by scoping default .df-form-text--value sizing behind :not([font-size]) so the SVG font-size presentation attribute wins (48/64px); the inert 0f60210 markup-only fix is now backed by gallery-render-size.a11y.spec.ts (getComputedStyle RED->GREEN, 18px->64/48px). VERIFICATION gap 1 closed at source+test level.
- [Phase 03]: [03-11 HALT 2026-12-16] Container regen from a PRISTINE worktree at HEAD 5f3512d fired three STOP conditions: (1) HEAD does not typecheck in isolation — 9156538's FormRenderer.tsx uses RectNode.roundedEnd whose type field lives ONLY in the uncommitted node.ts Phase-5 edits (03-10's "gates green" was measured on the contaminated tree, a false green; vite build passes because esbuild strips types); (2) in-container regen changed ALL 343 baselines, not the expected ~60 hero/arc-meter; (3) dimensional proof — committed baselines are uniform ~255x286 (last written by cd49fc5 "Adopt Emberline"), HEAD renders content-sized cards (e.g. 297x336). Root cause: 03-10 committed WHOLE FILES from the co-mingled tree, sweeping Phase-5 render changes (roundedEnd usage + card-sizing gallery.css rules) into 9156538 alongside the cascade fix. No commits made; worktree /tmp/df-0311-capture left for repro (`pnpm typecheck` fails there). Minor: plan's arc-meter `anchor: 'middle'` == 3 criterion is a transcription error — correct count is 2 (value+label; no caption node exists).
- [Phase 03]: [03-12] Committed EXACTLY the 17 render-path producer files from the co-mingled tree (roundedEnd field, displayFooterHeight export, 11 content-sized/rounded builders, container-max token, FormCard state-badge); reverted Gallery.tsx/App.tsx (imported excluded ../ui/Shell); left the non-render Phase-5/relay/ui/deploy/alpha body untouched for its own disposition
- [Phase 03]: [03-12] HEAD (b4f3aba) now typechecks + builds + tests + palette-validates in ISOLATION on a pristine worktree (all four gates exit 0; vitest 726 passed) — 03-11 STOP condition #1 CLOSED; Plan 03-13 can now re-bless all 343 baselines on this coherent HEAD
- [Phase 03]: [03-13 2026-12-16] Re-blessed ALL 343 gallery baselines (global diff, every PNG changed) in the pinned playwright:v1.66.0-noble container on 03-12's coherent HEAD, encoding the content-sized/rounded render truth per the [SU] Option-A ruling (commit bd5b861: 343 gallery PNGs all M + docs/forms-matrix-policy.md note; 0 added/deleted; 12 token-sheet sentinels byte-identical; no source touched). In-container at HEAD (NO --update-snapshots): test:forms 361/361 + test:a11y 33/33 — zero serious/critical axe across six themes, hero paints 48/64px (gallery-render-size.a11y.spec.ts), status-list twin Action-column DOM assertion green. One transient OPFS-worker flake (a11y.spec.ts:70, Phase-2, pre-existing) passed on clean re-run.
- [Phase 03]: [03-13 2026-12-16] Human-verify checkpoint APPROVED by user — content-sized hero/arc-meter/stat-tile/status-list renders blessed across six themes; A11Y-01 mandatory manual screen-reader pass recorded over TWO forms (status-list twin Action column + cells reachable without the SVG face; stat-tile twin fully announced). All three VERIFICATION gaps (hero cascade, arc-meter anchor, status-list twin Action) and all three 03-11 STOP conditions CLOSED end to end. Phase 3 ready for final re-verification (SC-1/SC-5 should now pass).

### Pending Todos

[From .planning/todos/pending/ — ideas captured during sessions]

None yet.

### Blockers/Concerns

- **Phase 5 replan (2026-12-20):** [SU] approved replanning Phase 5 around the shipped alpha. 05-CONTEXT.md Revision R1 holds the audit and decisions D-21..D-24. The old 05-0x plans moved to `superseded/`. OD-1 is resolved and **Phase 5.1 (React 19 + Vite migration, Waves 0–8A) is COMPLETE and deployed on `/`**. Phase 5 salience engine wiring into `BoardEnginePort` is now unblocked; OD-2 (what the engine ranks) remains to be ruled.
- **RESOLVED (2026-12-20, Wave 8A):** Guest telemetry privacy mismatch (`apps/web/public/alpha/telemetry.js` and `apps/web/src/workspace/api/telemetry.ts`) is fixed: telemetry is strictly gated on authenticated sessions, queued events drop on sign-out, and `workspace-cutover.a11y.spec.ts` asserts zero `/v1/telemetry/events` requests in guest mode.

- **Phase 3 remediation FULLY EXECUTED — 03-12 + 03-13 COMPLETE (2026-12-16):** [SU] round-4 Option-A ruling (land producers, re-bless 343) is now done end to end. **Step 1 (producer triage + commit) in 03-12 (commit b4f3aba):** 17 render-path producers landed in isolation; Gallery.tsx/App.tsx reverted; non-render Phase-5 body left uncommitted. **03-11 STOP #1 CLOSED** — pristine worktree at HEAD passes all four gates (typecheck/build/vitest 726/palette). **Step 2 (re-bless + verify) in 03-13 (commit bd5b861):** all 343 gallery baselines regenerated in the pinned playwright:v1.66.0-noble container on the coherent HEAD (global diff, every PNG changed; sentinels byte-identical; count 343); in-container test:forms 361/361 + test:a11y 33/33 green at HEAD; human-verify approved; A11Y-01 manual screen-reader pass recorded over two forms. **STOP #2 + #3 CLOSED.** Phase 3 PENDING only its final re-verification pass (SC-1/SC-5 should now pass against honest renders).
- **Phase-5 working-tree body:** committed out-of-band (d77c4a8..7f701b8) as the vanilla-JS alpha. The audit found Phase 5 incomplete (see ROADMAP Phase 5 Audit). Caveat for Phase 6: the planned `@dayflow/ui` package (`packages/ui/src/*`) and `apps/web/src/board/*` were never built. Phase 6 work that hooks into the board (alert surfaces, hero-verdict 👍/👎, quiet-queue chip, SR announcements) must target the shipped UI. Original note follows: the repo working tree carries a large uncommitted Phase-5 body that Plans 03-10/03-12/03-13 deliberately left untouched — untracked `services/relay/`, `apps/web/src/ui/`, `deploy/`, `apps/web/server.mjs`, `docs/AUTH-AND-USER-MANAGEMENT-SPEC.md`, `scripts/check-satellites.mjs`, alpha onboarding/satellites; plus modified relay shared-config wiring (`tsconfig.json`, `vitest.config.ts`, `pnpm-workspace.yaml`, `pnpm-lock.yaml`, `package.json`), `.env.example`, `docs/ROADMAP.md`, `DESIGN.md`, `README.md`, `apps/web/vite.config.ts`, alpha/orbit, inspector/sentinel edits, `.planning/phases/04-salience-engine/04-CONTEXT.md`. Must get its own disposition before it drifts or collides.
- **Requirement count drift:** REQUIREMENTS.md now carries 68 v1 requirements (original 62 + `TUNE-01..06` added 2026-12-16). Roadmap maps all 68 with zero orphans.
- **Calendar-gated, starts now regardless of phase order:** replay-corpus consent collection (Phase 2 is the earliest point histories can be captured; Phase 6 owns the runner) and the Gmail restricted-scope CASA assessment. Neither compresses with engineering effort.
- **Open legal question (research, LOW–MEDIUM confidence):** whether Google Takeout exports fall inside or outside the YouTube API ToS. Blocks YouTube normalizers; does not block the generic manual-import connector in Phase 7.
- **Unresearched gap:** minor-user/age-gating across youth-media connectors (COPPA, platform teen-account rules). Do not fold into any connector phase without its own research pass.
- **Perishable finding:** the fintech CORS measurements (2026-12-14, 24 endpoints) must be re-measured before each release; Phase 7 depends on them.
- GIT-STATE ANOMALY (03-10): working tree found far dirtier than STATE recorded post-03-09 halt -- ~41 unrelated modified source files + untracked packages/ui, services/relay, deploy trees (Phase-5/relay/orbit/onboarding/auth work) + 355 host-generated (non-container) baseline PNGs. 03-10 committed ONLY the four scoped gap files (9156538) and discarded the host PNGs; the unrelated uncommitted body was LEFT UNTOUCHED and needs its own disposition (likely Phase 5) before it drifts or collides with Plan 03-11 container regen.

### Quick Tasks Completed

| ID | Date | Description | Status |
|----|------|-------------|--------|
| 261217-2ss | 2026-12-17 | Microsoft OIDC sign-in added alongside Google and Apple (relay, migration 002, login page, tests, docs) | Done in working tree, uncommitted and not deployed. Providers activate when their `.env` credentials are set |

## Session Continuity

Last session: 2026-12-16T00:00:00.000Z
Stopped at: Completed 03-13-PLAN.md — all 343 baselines re-blessed in container (bd5b861), human-verify approved, A11Y-01 SR pass recorded; Phase 3 ready for final re-verification. Phase-5 uncommitted body still awaiting its own disposition.
Resume file: None
