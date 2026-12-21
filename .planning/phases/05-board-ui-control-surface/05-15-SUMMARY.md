---
phase: 05-board-ui-control-surface
plan: 15
subsystem: web-workspace
tags: [orbit, board-02, board-06, board-08, adr-0014, motion, calm-shelf, d-03, d-16, e2e]

requires:
  - phase: 05-board-ui-control-surface
    plan: 13
    provides: live engine entries (engine tiers, engine-shelved at tier `shelved`), shelvedEntries with shelfReason
  - phase: 05-board-ui-control-surface
    plan: 05
    provides: stubNetwork, installClock, expectCleanAxe, workspace-regression spec
provides:
  - placeOrbitNodes, splitOrbitEntries, isShelvedEntry, shelfLabelFor, ORBIT_DOCK, INNER_RING / MIDDLE_RING / SHELF_RING (orbit/orbitLayout.ts)
  - motionFreeze, FREEZE_REASONS, FreezeReason, useMotionFrozen (orbit/motionFreeze.ts)
  - OrbitStageIsland `shelvedEntries` prop; node attributes data-widget-id / data-tier / data-hero; stage data-motion; canvas data-yaw
  - Fullscreen In-orbit list in orbit order with a "Calm shelf · N" section; rows carry data-watch-id
  - apps/web/e2e/workspace-orbit.a11y.spec.ts (8 tests)
affects: [05-16 spread (sets 'spread'), 05-17 palette (sets 'palette'), 05-19 grid toggle, 05-20 calm shelf strip, 05-21 Why popover/overlay (sets 'why-popover'/'why-overlay'), Privacy Curtain owner (sets 'privacy'), Dialog owner (sets 'dialog')]

tech-stack:
  added: []
  patterns:
    - "The orbit is a pure function of engine order and tiers: placeOrbitNodes keeps input order one-to-one; geometry only encodes rank ring, tier size and shelf"
    - "One freeze store for ADR-0014: every trigger owner calls motionFreeze.set(reason, on); the RAF loop reads motionFreeze.isFrozen() each frame"
    - "Satellite ellipses are sized from the calm-shelf ring so no pill ever covers a node disc (WCAG 2.5.8)"
    - "Order invariants in e2e are read in one page.evaluate so an engine snapshot cannot land between the two reads"

key-files:
  created:
    - apps/web/src/workspace/orbit/orbitLayout.ts
    - apps/web/src/workspace/orbit/orbitLayout.test.ts
    - apps/web/src/workspace/orbit/motionFreeze.ts
    - apps/web/src/workspace/orbit/motionFreeze.test.ts
    - apps/web/e2e/workspace-orbit.a11y.spec.ts
  modified:
    - apps/web/src/workspace/orbit/OrbitStageIsland.tsx
    - apps/web/src/workspace/orbit/OrbitFullscreenView.tsx
    - apps/web/src/workspace/orbit/orbit-stage.css
    - apps/web/src/workspace/orbit/OrbitCard.tsx (outside files_modified, 1 prop)
    - apps/web/e2e/workspace-engine.a11y.spec.ts (outside files_modified, hero check scoped)
    - apps/web/e2e/workspace-regression.a11y.spec.ts (outside files_modified, 05-13 handoff flake fix)

key-decisions:
  - "User-shelved Watches (shelvedEntries) DO appear on the orbit's calm-shelf ring, with engine-shelved ones: D-16 says nothing is silently removed, and the plan's e2e requires a muted Watch to be dimmed with 'shelved: Muted'. OrbitStageIsland takes a new optional shelvedEntries prop"
  - "Orbit order = splitOrbitEntries: on-board entries in engine order, then engine-shelved (engine order), then user-shelved. The fullscreen In-orbit list uses the same split. Observed day-0 engine order already puts its shelved ids last, so the Overview list (raw entries) still matches the orbit; a user-shelved Watch appears on the orbit but not in the Overview In-orbit list until 05-20 adds the shelf strip there"
  - "Dock: rankItem.isHero; with no hero (one tick after a scenario switch), the first entry still on the board; index 0 only if every entry is shelved. The docked node is never dimmed"
  - "Shelved nodes recede to symbols (DESIGN.md: 'rear nodes recede to symbols'): dimmed dashed disc, label hidden until hover, keyboard focus or selection; accessible name and title carry name and reason. Only the disc is dimmed, so a shown label keeps legible contrast"
  - "Ring geometry tightened (inner 11/12 %, middle 17/19 %, shelf 24/27 %) and the satellite ellipses are floored at the shelf ring + pill/disc clearance. With the first draft (shelf at 35 %) a shelf disc landed on the inner satellite ring and axe flagged the GitHub satellite on /orbit"
  - "The coast after a user drag may still decay while the only freeze reasons are pointer/focus (it is the user's gesture settling, not ambient motion). Reduced motion, Keep-still and every other reason stop it"
  - "data-hero='true' now exists on the In-orbit hero row AND the docked orbit node, so 'one hero' is asserted per surface"

requirements-completed: [BOARD-02, BOARD-06, BOARD-08]

duration: ~25min
completed: 2026-12-20
---

# Phase 5 Plan 15: Orbit as an Honest Engine View Summary

**The orbit is now placed by a pure function of the engine's order and tiers. The hero docks front-center below the globe midline and stays there whatever is focused. Node size follows tier. Ranks 1-4 sit on the inner ring and the rest of the board on the middle ring. Shelved Watches (engine calm shelf and user-muted/snoozed/paused/essential-only) sit on a dimmed outermost ring with their reason. Nodes come before satellites in the DOM. One ADR-0014 freeze store stops all ambient motion, and a Playwright motion audit proves it.**

## Performance

- **Duration:** about 25 min (20:56 to 21:21 EST)
- **Tasks:** 3, plus one test-fix commit
- **Files:** 5 created, 6 modified, 0 deleted

## Accomplishments

### Placement (`orbit/orbitLayout.ts`)
- `placeOrbitNodes(entries, { focusedId })` returns one `PlacedOrbitNode` per entry, in input order: `{ id, leftPct, topPct, size, docked, focused, dimmed, shelfLabel? }`.
- Exactly one node is docked, at 50 / 58. Focusing another node only sets `focused: true`; it never moves into the dock.
- Sizes: hero `xl`, primary `lg`, standard `md`, compact and shelved `sm`.
- Rings are arcs centered on the top that leave the bottom open, so nothing crowds the dock. The shelf ring is at least 1.4 × the middle ring on both axes.
- Shelf labels: "Muted", "Snoozed", "Paused", "Essential only", and "Shelved" for the engine's own shelf.
- `splitOrbitEntries(entries, shelvedEntries)` returns `{ board, shelf }`. It de-duplicates and never shelves the hero.
- 19 unit tests cover order, dock, the no-hero fallbacks, focus not moving, tier sizes, ring radii, shelf labels, bounds, determinism and distinct coordinates.

### Freeze store (`orbit/motionFreeze.ts`)
- `FREEZE_REASONS` lists exactly the 11 ADR-0014 triggers.
- `motionFreeze.set / isFrozen / reasons / subscribe / getSnapshot / reset`:
  - the reason array is frozen and kept in canonical order;
  - it is replaced only on a real transition, so the snapshot is stable;
  - subscribers are notified only on transitions.
- `useMotionFrozen()` wraps the store with `useSyncExternalStore`.
- 8 unit tests.

### Orbit stage (`OrbitStageIsland.tsx`, `orbit-stage.css`)
- Nodes are placed by `placeOrbitNodes(orbitEntries, { focusedId })`.
- `<fieldset class="df-orbit-nodes">` now comes before the satellite pill and `.df-sat-layer` in the DOM. Stacking is unchanged and comes from z-index: pills 15, nodes 20 (shelf 18), hovered pill 35.
- Each node button has:
  - `data-widget-id`, `data-tier`, `data-hero`;
  - the classes `df-orb--{size}`, `is-focused` and `df-orb--dimmed`;
  - an `aria-label` of "N. Name[, hero, K updates][, shelved: Reason]".
- RAF loop:
  - `const reduced = motionFreeze.isFrozen() || stillRef.current || prefersReducedMotion();`
  - writes `data-yaw` on the canvas only when it changes.
- Freeze sources owned by the stage:
  - `pointerenter/leave` → `pointer`;
  - `focusin/out` → `focus` (the `relatedTarget` check keeps focus moving inside the stage frozen);
  - `matchMedia` change → `reduced-motion`;
  - `visibilitychange` → `hidden`;
  - the `stillMotion` prop → `keep-still`.
  - All of them are cleared on unmount.
- The stage exposes `data-motion="frozen|ambient"`.
- Satellite ellipses are floored at the shelf ring radius plus 64 px horizontally and 30 px vertically, in both card and fullscreen sizes.
- Disc sizes use spacing tokens: 48, 40, 32 and 28 px. The smallest is still above 24 px.

### Fullscreen (`OrbitFullscreenView.tsx`)
- The In-orbit rail renders `splitOrbitEntries(scopedEntries, scopedShelved)`: the board rows, then an `<h3>Calm shelf · N</h3>` and the shelf rows.
- Shelf rows show their reason badge. Rows carry `data-watch-id`, not `data-widget-id`, so 05-19's `[data-widget-id]` grid-order selector does not match list rows.
- "All interests · N" now counts board + shelf.

### E2E (`workspace-orbit.a11y.spec.ts`, 8 tests, 301 lines)

| # | Test | What it checks |
|---|---|---|
| 1 | DOM order | Node ids equal the In-orbit row ids (one evaluate). `compareDocumentPosition` puts the fieldset before `.df-sat-layer`. Tab goes from node 1 to node 2. |
| 2 | Hero dock | The docked node is unique and `xl`, with aria-label `1. …, hero, N updates`. It is centered horizontally and below the midline. Clicking another node sets `aria-current` and `is-focused`; the hero's id and bounding box do not change. |
| 3 | Tier sizes | The hero is the widest; compact and shelved are at least 24 px; standard is wider than compact. |
| 4 | Calm shelf | After Mute Culture, the node is `df-orb--dimmed` with aria-label `…shelved: Muted`, still focusable. Every shelf radius is larger than every board radius. The rail shows "Calm shelf · N" with a Muted badge, and the order invariant still holds with Culture last. |
| 5 | Reduced motion | Yaw, every satellite transform and every node box are identical 500 ms apart; `data-motion="frozen"`. |
| 6 | Infinite animations | `document.getAnimations()` has no infinite animation under reduced motion. With motion allowed, any infinite animation must be on the ADR-0014 allow-list (LoginSwirl keyframes, `df-ws-ticker-scroll`). |
| 7 | Ambient and freezes | Ambient yaw advances. Pointer within the stage freezes it (samples equal 500 ms apart), and leaving thaws it. Tune → Still motion freezes it with the pointer elsewhere. |
| 8 | Satellite clearance | Across six samples of drifting satellites on `/orbit`, no satellite pill rect intersects a node rect. |

Axe runs in tests 1, 2, 4, 7 and 8.

## Task Commits

1. **Task 1:** `40af68b`, feat: pure orbit placement and ADR-0014 freeze store.
2. **Task 2:** `87c153a`, feat: the orbit follows engine order, docks the hero, rings the calm shelf and freezes per ADR-0014.
3. **Task 3:** `b5304a6`, test: orbit order, hero dock, calm-shelf ring and the ADR-0014 motion audit.
4. **Handoff fix:** `293ab69`, test: read the In-orbit list and orbit labels in one evaluate.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] A satellite pill covered a calm-shelf disc (axe target-size on /orbit)**
- **Found during:** Task 2. The cutover spec's axe run on `/orbit` flagged `a[href$="github.com/"]`.
- **Issue:** in the first draft the shelf ring (35 % / 34 %) sat on the inner satellite ellipse (0.77 × 44 %). With 23 satellites, a pill crossed a shelf disc.
- **Fix:**
  - tightened the rings to inner 11/12 %, middle 17/19 % and shelf 24/27 %;
  - floored both satellite ellipses at the shelf ring plus the pill/disc clearance;
  - shelf labels are hidden until hover, focus or selection.
- **Verification:** e2e test 8 samples drifting satellites.
- **Files:** `OrbitStageIsland.tsx`, `orbitLayout.ts`, `orbit-stage.css`
- **Commit:** `87c153a`

**2. [Rule 3 - Blocking] OrbitCard had to pass `shelvedEntries` (file outside files_modified)**
- The island cannot show user-shelved Watches unless the Overview card passes them.
- Change: one memo and one prop in `OrbitCard.tsx`. 05-14 does not touch this file. 05-19 edits it later.
- **Commit:** `87c153a`

**3. [Rule 3 - Blocking] `workspace-engine.a11y.spec.ts` asserted `[data-hero="true"]` count 1 page-wide (file outside files_modified)**
- The plan puts `data-hero` on orbit nodes, so the docked node made the count 2.
- The 5 assertions now use a `listHero(page)` helper scoped to the In-orbit list. The orbit's own dock is asserted in the new spec.
- **Commit:** `87c153a`

**4. [05-13 handoff] Flaky "In-orbit list order equals the Orbit node DOM order" (file outside files_modified)**
- It failed 1 of 3 and 1 of 16 runs here: the expected list was in stub order while the orbit was already in engine order.
- As the handoff suggested, a `rankedAndOrbit(page)` helper now reads both in one `page.evaluate`.
- After the fix it passed 15/15 with `--repeat-each=15`, plus all repeat runs below.
- **Commit:** `293ab69`

### Interpretations

- **TDD:** Task 1 was written implementation-first and committed with its tests in one `feat` commit, with no separate RED commit. The tests were then run green.
- **Dimmed:** the plan's `opacity: var(--df-opacity-muted, 0.55)`:
  - no opacity token exists, so a literal 0.55 is used;
  - it is applied to the disc only. On the whole node it would have dropped label contrast below WCAG 1.4.3.
- **Motion audit:** this does not use `page.emulateMedia` alone. Tests 5 to 7 also sample `data-yaw` (added in Task 2, as the plan allowed) and `data-motion`.
- **Calm-shelf words:** dimmed nodes do not show the reason visibly. It is in the accessible name, the `title` and the fullscreen list badge.

## Issues Encountered / Notes for Later Plans

- **`workspace-cutover.a11y.spec.ts` is network-dependent.**
  - It is not network-stubbed and waits for `networkidle`, so `page.goto` / axe time out intermittently on this host.
  - The same failure reproduces on an unmodified 1dfc5aa build: a scratch worktree, 2/2 failed at `/#login?token=…` networkidle.
  - It passed in the full a11y run (75/75). Not modified.
- **Freeze reasons for later plans to wire** (ADR-0014; set them where the surface opens and closes):
  - 05-16 spread: `motionFreeze.set('spread', open)`
  - Why popover / overlay (05-21): `'why-popover'` / `'why-overlay'`
  - ⌘K palette: `'palette'`
  - `Dialog.tsx` open state: `'dialog'`
  - Privacy Curtain (`state.tuning.privacy`): `'privacy'`
  - Until then, ambient motion keeps running under an open dialog, palette or curtain (it already stops for pointer, focus, reduced motion, Keep-still and hidden).
  - `import { motionFreeze } from '../orbit/motionFreeze'`.
- **For 05-20 (Overview calm shelf):**
  - The Overview In-orbit list (`OverviewDeck.tsx`) still renders raw `entries` and leaves out user-shelved Watches. The orbit now shows them dimmed on the outer ring.
  - When the strip lands, render `splitOrbitEntries(entries, shelvedEntries)` there too, so the Overview list equals the orbit node order even if engine damping ever interleaves a shelved id.
- **For 05-19 (grid):**
  - Orbit nodes carry `data-widget-id` and `data-hero`.
  - Scope grid assertions to the grid section; only one face is mounted at a time.
  - Fullscreen list rows use `data-watch-id`, so they do not collide.
- **Hero on day 0:** with the live engine, the day-0 board is "Around town" as hero, 5 compact Watches on the inner and middle rings, and 7 engine-shelved Watches on the shelf ring, including "Weather & day".
- **Main chunk:** 287.60 kB (91.80 kB gzip), unchanged from 05-13.

## Known Stubs

None. Freeze reasons other than those owned by the stage are deliberately left to the plans that own those surfaces (listed above).

## Threat Model Coverage

- **T-05-15-01 (mitigate):** a single freeze store with all ADR-0014 reasons. The stage wires its own triggers. The e2e covers the motion audit (reduced motion, Keep-still, pointer) and the infinite-animation allow-list.
- **T-05-15-02 (accept):** shelf labels state only the reason ("Muted", …).

## Self-Check: PASSED

- **Files:** the 5 created files exist (`orbitLayout.ts/.test.ts`, `motionFreeze.ts/.test.ts`, `workspace-orbit.a11y.spec.ts`).
- **Commits:** 40af68b, 87c153a, b5304a6 and 293ab69 are on the branch. `git log 1dfc5aa..HEAD --diff-filter=D`: no deleted files.
- **Commands:**

| Command | Result |
|---|---|
| `pnpm install --frozen-lockfile` | OK |
| `pnpm typecheck` | exit 0 |
| `pnpm test` | 134 files, 1345 passed, 1 skipped (baseline 1318 + 27 new) |
| `pnpm test:core:coverage` | 457 passed (thresholds met) |
| `pnpm boundaries` | no violations (536 modules) |
| `pnpm boundaries:core-purity` | OK |
| `pnpm build` | exit 0 |
| `pnpm test:perf` | all budgets pass |
| `pnpm test:bundle` | clean, 32 assets |
| `pnpm validate:palette` | 0 blocking, 0 raw-color hits |
| `pnpm exec biome check . --diagnostic-level=error` | only the 2 pre-existing errors (3 "×" lines: `public/alpha/orbit.js`, `world-atlas.js`) |

- **Playwright,** with a scratch config on port 4393 (deleted afterwards):
  - `workspace-orbit` alone: 8/8.
  - orbit + regression + engine, `--repeat-each=3`: 69/69.
  - Fixed order test, `--repeat-each=15`: 15/15.
  - Full a11y project: 75/75.
  - Visual project: 361/361.
- **Acceptance greps:** all match.
  - `export const placeOrbitNodes`, `export const FREEZE_REASONS`, `placeOrbitNodes(`, `motionFreeze.isFrozen()`, `data-hero` and `Calm shelf`.
  - `df-orbit-nodes` is on line 375, before `className={arranged` on line 442.
  - 8 `^test(` lines and `getAnimations` in the spec.
