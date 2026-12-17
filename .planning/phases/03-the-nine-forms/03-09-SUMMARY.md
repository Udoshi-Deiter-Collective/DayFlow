---
phase: 03-the-nine-forms
plan: 09
subsystem: testing
tags: [visual-regression, playwright, baselines, superseded]
status: superseded

# Dependency graph
requires: []
provides:
  - "NOT EXECUTED — plan superseded. Round-2 gap-closure procedure (scoped hero + arc-meter baseline regen) halted 2026-12-16 when the container regen proved the hero fontSize fix 0f60210 INERT (0/30 hero PNGs changed; CSS cascade defeat)."
affects: [03-10, 03-11, 03-12, 03-13]

# Tech tracking
tech-stack:
  added: []
  patterns: []

key-files:
  created: []
  modified: []

key-decisions:
  - "SUPERSEDED: the 03-09 halt produced round-3 plans 03-10 (source fix: scoped :not([font-size]) cascade fix + rendered-size test) and 03-11 (container re-capture). 03-11 then halted on an incoherent HEAD, and the [SU] round-4 ruling (STATE.md Blockers, 2026-12-16, Option A) replaced the scoped ~60-PNG regen with a FULL 343 re-bless via plans 03-12 + 03-13."

patterns-established: []

requirements-completed: []
---

# Plan 03-09 — SUPERSEDED (not executed)

This plan's procedure (regenerate only the stale hero + arc-meter baselines in the pinned
`playwright:v1.66.0-noble` container, then re-run the gate suite) was HALTED at execution
on 2026-12-16: the in-container regen proved the hero fontSize fix `0f60210` was inert
(React emits `fontSize` as an SVG presentation attribute, which loses the cascade to
`gallery.css` — 0/30 hero PNGs changed, sha256-proven). The halt addendum lives in
`03-VERIFICATION.md`; the decision log entry is in STATE.md (`[03-09 HALT 2026-12-16]`).

Its remediation was re-planned as:
- **03-10** (executed, `9156538`) — the source-level cascade fix + rendered-size regression test
- **03-11** (halted; see its own supersession summary) — the container re-capture
- **03-12 + 03-13** — the [SU] round-4 Option-A ruling: land the render-truth producers,
  then re-bless ALL 343 baselines (global content-sized re-bless, not the scoped ~60-PNG
  delta this plan prescribed)

No commits were made under this plan ID. Marked superseded so the phase plan index does
not treat it as pending executable work; executing it now would regenerate baselines
against the [SU] ruling.
