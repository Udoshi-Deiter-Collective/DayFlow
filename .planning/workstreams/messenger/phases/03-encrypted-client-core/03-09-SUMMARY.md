---
phase: 03-encrypted-client-core
plan: 09
subsystem: security
tags: [messenger, relay, identity-check, step-up]
provides: ["purpose messenger.start_again (server-opened)", "four routes under /v1/messenger", "identity-check-harness.ts for later plans"]
affects: [03-10, 03-13, 03-15, 03-16, 03-20]
key-files:
  created: [identity-check.ts, identity-check-routes.ts, identity-check-harness.ts, identity-check-routes.test.ts, identity-check-attacks.test.ts, identity-check-proof-attacks.test.ts (services/relay/src/messenger), services/relay/integration/identity-check.itest.ts]
  modified: [auth/step-up.ts (one purpose line), messenger/http.ts, server.ts, index.ts, messenger/test-harness.ts, messenger/flag-off.test.ts, integration/relay-harness.ts, integration/real-policy.ts]
requirements-completed: []
completed: 2026-12-25
---

# Phase 3 Plan 09: The Identity Check and Its Attacks

**A session alone starts nothing: the relay opens the shared check for the one method that counts, and turns its proof into a permission only if fresh facts still name that method**

## Routes (all unrecorded, `no-store`, hidden with 404 while the messenger is off)

| Route | Body | Answer |
|---|---|---|
| `GET /v1/messenger/identity-check` | | `{ choice, maskedEmail, afterLoss[] }`; `choice.kind` is `now`, `after_wait`, `settling {until}`, `sign_in_again` or `none` |
| `POST /v1/messenger/identity-check` | `{ way: "now" }` | `{ checkId, methods, expiresInSeconds }`, or 409 `WAY_NOT_OPEN`. Answer the check at the shared `/v1/auth/step-up/*` routes |
| `POST /v1/messenger/reset-permissions` | `{ way: "now", stepUpProof }` | `{ permissionId, expiresAt }`, or 403 `STEP_UP_REQUIRED` |
| `PUT /v1/messenger/reset-permissions/:id/key` | `{ masterKey }` (43 base64 characters) | the same permission, or 403 `STEP_UP_REQUIRED` for every cause |

A browser cannot open `messenger.start_again` at `/v1/auth/step-up`. A sign-in in the last 10 minutes
is never enough here. Audit: `messenger.identity_check_passed` / `_failed`, with the method only.
`BuildServerOptions.resetStore` is new: give it with the other three stores.

## Attacks, each ending without a permission (test file, describe: result)

`identity-check-attacks.test.ts`, 27 passed: stolen session (passkey; authenticator) · the patient
attacker with a stolen session (add; delete), and with the owner's proof · replacing an
authenticator · step down (48 hours in all) · step up from the mailbox, with `accepted risk (D-45):
a passkey added with an email code counts after 24 hours` · sign-in through a provider · nothing
stronger than email · another account · a claimed wait or first setup · an account or device that
may not act (suspended, deletion scheduled, revoked, pending).

`identity-check-proof-attacks.test.ts`, 37 passed: parallel ties and a tie after a void (20 rounds)
· replay of a proof, a check and a permission request · parallel requests (20 rounds) · restart of
the relay between start and proof · cross-use between purposes, both ways, for every method ·
a factor changed or added between proof and use, and between start and proof · guessing.

`identity-check-routes.test.ts`, 32 passed. `reset-store.pg.test.ts` runs the parallel ties, grants
and void-against-tie on Postgres (30 rounds). Live: `identity-check.itest.ts`, 2 passed in slot 1.

## Found on the way

- Codes share 10 per 15 minutes and 20 per day **per device** (the plan said "per session"), and
  100 per day per account, across all purposes: the merged limits.
- A remaining settled passkey still gives a permission after another passkey was removed (plan 08).
- No route makes an account with a provider and no verified address, and none changes an address:
  the first rule is tested on facts, "another address added between proof and use" has no test.
- Accepted class of D-45, narrower: a session stolen within 10 minutes of a complete sign-in, on an
  account without an authenticator, can add a passkey that counts after 24 hours and a sign-in with it.

**Checks:** `pnpm lint`, `pnpm typecheck`, `pnpm boundaries`, `pnpm test:relay` (1690 passed, 294
skipped for lack of a database): exit 0. `src/auth/*.test.ts` unchanged. Commit `10eaa0c`.
