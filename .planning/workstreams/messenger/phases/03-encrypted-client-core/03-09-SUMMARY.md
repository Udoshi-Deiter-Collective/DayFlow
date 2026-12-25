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
attacker, with a stolen session alone (add; delete) · the same two changes with the proof of the
rightful person · replacing a verified authenticator · step down, as the shared check allows it
today (48 hours in all) · step up from the mailbox (D-45), with `accepted risk (D-45): a passkey
added with an email code counts after 24 hours` · sign-in through a provider (existing account;
new account) · nothing stronger than email, and a person who says that the passkey is lost ·
another account · someone claims a finished wait or an interrupted first setup · an account or a
device that may not act (suspended, deletion scheduled, revoked, pending).

`identity-check-proof-attacks.test.ts`, 37 passed: two parallel ties, and a tie after a void (20
rounds) · replay of a proof, a check and a permission request · two parallel requests (20 rounds
each) · the relay is restarted between start and proof (Redis kept: once; Redis empty: refused) ·
cross-use between purposes, both ways, for passkey, authenticator and email, sign-in and device
recovery · something changes between proof and use · a factor is added between proof and use · the
same changes between the start of the check and the proof · guessing.

`identity-check-routes.test.ts`, 32 passed. `reset-store.pg.test.ts` runs the parallel ties, grants
and void-against-tie on Postgres (30 rounds). Live: `identity-check.itest.ts`, 2 passed in slot 1.

## Limits, from the merged code

Codes (authenticator, recovery, email) share 10 per 15 minutes and 20 per day **per device**, and
100 per day per account, across all purposes. The plan said "per session"; the merged limit counts
per device, so a new sign-in on the same device gives no new tries. A device that has used up its
tries leaves another device of the owner free until the account reaches 100.

## Found on the way

- A remaining settled passkey still gives a permission after another passkey was removed (plan 08).
- No route makes an account with a provider and no verified address; the rule is tested on facts.
- No route changes an address, so "another address added between proof and use" has no test.
- Accepted class of D-45, narrower: a session stolen within 10 minutes of a complete sign-in, on an
  account without an authenticator, can add a passkey that counts after 24 hours and a sign-in with it.

## Checks

`pnpm lint`, `pnpm typecheck`, `pnpm boundaries`, `pnpm test:relay` (1690 passed, 294 skipped for
lack of a database): exit 0. `services/relay/src/auth/*.test.ts` unchanged. Commit `10eaa0c`.
