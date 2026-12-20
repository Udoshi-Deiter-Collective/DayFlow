# 05-FIX: First tier commit is free

**Type:** Deviation fix (Rule 1, bug), found by the 05-10 executor. It is not a numbered plan.
**Scope:** `packages/core/src/engine/tick.ts` and `tick.test.ts` only. `packages/core/src/damping/*` is unchanged.
**Commits:** `9f6e58f` (test, RED), `2b0bfd1` (fix, GREEN)

## What was wrong

In `tick`'s `dampTiers`, a widget's first commit (from `currentTier === undefined` to its band tier) went through dwell and then through the move budget. Before that commit, `withCommittedTiers` was already drawing the widget at that band tier. So the commit moved nothing, yet it was charged.

- A fresh 13-Watch board used up the 3/h budget for about 4–5 h. Under Keep-still (1/h), it used it up for about 13 h.
- While the budget was spent, a real spike could not move the board.
- 05-10's engine-core tests worked around this by warming the board for 5–8 h first.

## Rule now

The budget meters **visible** movement. A widget with no committed tier commits its band tier immediately and for free: no dwell and no budget charge, the same as T0 alerts and user intents. Dwell, hysteresis and budget then govern every later change.

- **Seeding grants no free reorder.** The first commit is not added to `changed`, so it does not make the widget movable in order damping.
  - A widget newly added to the board was already movable, because `mergeHeldOrder` treats any widget missing from the prior order as movable. Appearing is not a move, so this matches the new rule. Every existing widget keeps its prior relative order.
  - A widget that was already rendered without a committed tier gets its tier seeded for free. Moving ahead of other widgets is still a charged reorder.
- **Focus lock with intents** (`lockedIntentTick`) now seeds every newly rendered widget at the tier it is drawn at. On the next unlocked tick the widget is damped from that tier. Before this fix, it could silently re-tier as a "first" commit.

## Tests

Added to `tick.test.ts` (block `first tier commit is free (05-FIX)`). The fresh-board tests run under both standard and Keep-still:

- **Seed tick:** on a fresh 13-widget board, tick 1 commits all 13 band tiers, charges nothing and owes no reflow.
- **Within-tier spike:** after the seed and 10 steady ticks, a within-tier spike moves on the next tick and is charged exactly one move.
- **Tier-crossing spike:** P1 rises from primary to hero with no change in order. It commits after its dwell (2 ticks, or 10 under Keep-still), charged one move.
- **Added widget:** a widget added to a settled board whose budget is spent commits for free. The rest of the board holds its order.
- **No free reorder:** a first commit does not buy a free reorder. The widget's order is held and a reflow is owed.
- **Focus lock with intents:** a newly rendered widget is seeded, and hysteresis applies on the next tick.

Three existing tests assumed the seed was gated by dwell and were rewritten:

- The Keep-still 10-tick dwell test now checks dwell on a real tier change after the seed.
- The tick-threading test now expects all 60 tiers to be seeded on tick 1.
- The test where a change deferred under lock commits on the next unlocked tick now expects all 60 tiers seeded on the first unlocked tick.

05-10's warm-up workaround in `apps/web/src/workspace/engine/engine-core.test.ts` was left as-is and still passes.

## Golden impact

None. `__golden__/layout-60.json` is unchanged and the golden test passes without regeneration. The golden is a single tick from `EMPTY_ENGINE_STATE`. That layout was already solved from band tiers, so it is unchanged. Only the returned state differs: `tierByWidget` is now fully seeded.

## Observation (not changed)

Order damping and tier damping are budgeted separately. A spike that raises a widget's salience rank can therefore be charged once for the reorder, as soon as it happens, and again when its tier change commits after dwell. Under Keep-still, the tier change can then be deferred for an hour. This is the 05-01 design, not this defect. It is worth revisiting if users perceive a reorder followed by a resize as one move.
