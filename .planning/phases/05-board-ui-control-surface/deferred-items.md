# Phase 05 deferred items

Out-of-scope discoveries logged during plan execution (not fixed by the plan that found them).

## From 05-22

- **Flaky under parallel load: `workspace-orbit.a11y.spec.ts` › "ambient yaw runs, and freezes on Keep-still and on pointer within the stage".** With `--repeat-each=5 -g "ambient yaw"` it fails 3 of 5 on the base commit `258ec48` too, so 05-22 did not cause it. The yaw holds, but the satellite transforms differ between two frozen samples 500 ms apart. The ring geometry is re-measured every frame from pill `offsetWidth`, so a late font or layout settle moves the frozen pills. A single run and the full a11y project (4 workers) pass. Fix candidates: wait for `document.fonts.ready` and two stable samples before `held`, or freeze the ring geometry along with the drift while frozen (owner: whoever next touches `OrbitStageIsland` motion or the orbit spec).
- **The same Escape race as the 05-22 Why popover fix exists in the ⋯ menu inside the spread (`ActionCluster` + `ui/Popover.tsx`).** The first menu item takes focus one frame after the menu opens. An Escape pressed in that frame reaches the spread's Dialog `onKeyDown` and closes the whole spread. Fix: in `Popover`, catch Escape on the window in the capture phase while open (the approach `WhyPopover` takes). `Popover.tsx` is owned by 05-24 this wave.
