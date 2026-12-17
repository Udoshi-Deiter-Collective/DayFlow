---
phase: 03-the-nine-forms
plan: 11
subsystem: testing
tags: [visual-regression, playwright, baselines, superseded]
status: superseded

# Dependency graph
requires:
  - phase: 03-the-nine-forms
    provides: "03-10's committed source state (9156538) — the HEAD this plan's capture was to run on"
provides:
  - "NOT EXECUTED past Task-1 Step 0 — HALTED on three STOP conditions (2026-12-16): (1) HEAD does not typecheck in isolation (FormRenderer.tsx roundedEnd consumer committed without its node.ts producer); (2) in-container regen changed ALL 343 baselines, not the expected ~60; (3) committed baselines are Emberline-era uniform ~255×286 while HEAD renders content-sized cards."
affects: [03-12, 03-13]

# Tech tracking
tech-stack:
  added: []
  patterns: []

key-files:
  created: []
  modified: []

key-decisions:
  - "SUPERSEDED by the [SU] round-4 ruling (STATE.md Blockers, 2026-12-16, Option A: land the producers, re-bless all 343). This plan's scoped ~60-PNG hero+arc-meter delta expectation is explicitly superseded — the ruling ACCEPTS the global content-sized/rounded render truth, so the regen delta is GLOBAL by design. 03-13 states: 'note its ~60-PNG delta expectation is SUPERSEDED — this round is a GLOBAL re-bless.'"
  - "The halt was the correct behavior: never bless baselines on a HEAD that does not typecheck in isolation. The pristine-worktree gate this halt established is carried forward as 03-12's acceptance gate and 03-13's precondition."

patterns-established:
  - "Pristine-worktree isolation gate: before blessing visual baselines, a fresh `git worktree add --detach` checkout of HEAD must pass `pnpm install --frozen-lockfile && pnpm typecheck && pnpm test -- --run` — greens measured on a contaminated working tree are not trusted."

requirements-completed: []
---

# Plan 03-11 — SUPERSEDED (halted at Task 1, not executed)

This plan HALTED on 2026-12-16 at Task 1 after its Step-0 pristine-worktree precondition
fired three STOP conditions (full detail: STATE.md decision `[03-11 HALT 2026-12-16]` and
the Blockers section):

1. **HEAD half-landed** — `pnpm typecheck` FAILS on a pristine checkout: commit `9156538`
   landed FormRenderer.tsx's `node.roundedEnd` consumer without the `node.ts` producer
   (03-10 committed whole files from a co-mingled tree; its "gates green" was a false
   green measured on the contaminated tree — vite build passes only because esbuild
   strips types).
2. **Global baseline divergence** — in-container regen changed ALL 343 baselines, not the
   expected ~60 hero/arc-meter subset.
3. **Dimensional proof** — committed baselines are uniform ~255×286 (Emberline era,
   `cd49fc5`); HEAD renders content-sized cards.

No commits were made under this plan ID. Repro worktree was left at
`/tmp/df-0311-capture`.

**[SU] ruling (2026-12-16, Option A):** land the producers, re-bless all 343. The Phase-5
visual render work (rounded data-end bars, content-sized cards) is ACCEPTED as the
product's render truth. The remediation is:
- **03-12** — triage the co-mingled tree, commit exactly the 17 render-path producer
  files, prove typecheck + vitest on a pristine worktree
- **03-13** — regenerate ALL 343 baselines in the pinned container on that coherent HEAD,
  full gate suite, human-verify + A11Y-01 screen-reader checkpoint

Marked superseded so the phase plan index does not treat the halted procedure as pending
executable work; its scoped-delta expectations contradict the ruling that replaced it.
