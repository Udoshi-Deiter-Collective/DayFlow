---
phase: 03-encrypted-client-core
plan: 22
status: complete
completed: 2026-12-24
---
# Phase 3 Plan 22: The way into the messenger Summary

The topbar's dialog asks the relay whether messages are offered, gathers the facts for the table "Which screen opens", and shows T1 to T3, U1 and G1 to G6. The package loads only for people who may use it.

## Commits
- `cef517a` test: what each answer to the sign-in refresh does (before the change)
- `4643aa4` feat, in `packages/messenger/src/local`: `anyStoreLeft()`, and `KEPT_AFTER_END_MS` is exported
- `ed068a2` feat: app, screens and tests, together with the screens of 03-23

## What later plans use
- `useMessenger.ts` (facts, looking again), `messengerApi.ts`, `localData.ts`, `clientHolder.ts` (one client per tab; it outlives the dialog), `MessengerScreen.tsx`
- The scope of local data is the account ID
- `authStore`: `accountId` and `failedRefresh`; only `DEVICE_REVOKED` deletes, everything else keeps the store for 7 days
- `messaging-names.json`: one list of names that both the app's and the relay's tests read

## Checks
Lint, types, boundaries: clean. `pnpm test`: 3,817 passed, 265 skipped. Messenger browser tests with axe, both themes, 1280 and 320px: 46 passed, with those of 03-23. First load grew by 437 of 1,024 B since 95beb3c. Package JS: 354,249 of 368,640 B.

## Deviations
- Vitest has no DOM here, so the test of `authStore` is a browser test (`workspace-refresh-outcome.a11y.spec.ts`).
- One commit for the screens of both plans, because `MessengerFlow` needs all of them to compile.
- `wait`, `mark`, `hasRecord` and `resume` are fixed values until starting again is built (changed order).

## Bookmarked
- Before 03-07 is merged, the client has no `keys`, so an allowed person ends at U1.
- `hasOtherConfirmedDevice` stays `unknown` until plan 20, which leads to U1 in row 12.
- After a chosen sign-out the store stays until plan 26, which must close the client and delete stores and note.
- `retryAfterSeconds` of the relay is not used by the app.
- If the relay cannot be reached at the start, a person without a note sees today's text.
