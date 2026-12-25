---
quick_id: 261224-sup
status: complete (committed on fix/fresh-identity-check, not pushed, not deployed)
date: 2026-12-24
---

# Quick 261224-sup — Fresh identity check summary

## Outcome

A session alone can no longer add or remove a passkey, or start or replace an authenticator.
A new authenticator changes nothing until it is confirmed. The owner gets an email about every
change. No database migration.

## Interface for later features

Module `services/relay/src/auth/step-up.ts`:

- `STEP_UP_PURPOSES`: the closed list (`passkey.add`, `passkey.remove`, `totp.enroll`). A new
  purpose is one line: `{ action, openedBy: 'client' | 'server', recentSignIn }`.
- `authenticateSession(ctx, request, reply)`: an approved session whose sign-in still exists.
- `openStepUp(ctx, session, purpose, limits)`: starts a check. `limits` is
  `{ methods?, credentialIds? }`. With `openedBy: 'server'` the browser cannot open the check itself.
- `requireStepUp(ctx, reply, session, purpose, proof, limits)`: uses up a proof. Returns a
  `StepUpResult` with account, family, purpose, source (`check` or `recent_sign_in`), method and
  passkey credential ID, or answers `403 STEP_UP_REQUIRED` and returns null. Pass the same limits
  here as to `openStepUp`.
- `stillHolds(ctx, result)`: whether the passkey or authenticator behind the check is still there.
  `requireStepUp` asks it too. Store the whole `StepUpResult` and ask again before a later step.

Routes in `step-up-routes.ts`: `POST /v1/auth/step-up`, `/step-up/passkey/options`,
`/step-up/email/start`, `/step-up/verify`. New: `DELETE /v1/auth/totp/enroll`. Protected routes take
`stepUpProof` in the body. Web: `useStepUp()` and `StepUpDialog` in
`apps/web/src/workspace/auth/StepUpDialog.tsx`; `withIdentityCheck()` in the Alpha `onboarding.js`.

## Decisions

- **Email code with a passkey but no authenticator: accepted.** Email sign-in alone opens such an
  account today, so the check is as strong as a full sign-in. With a verified authenticator, email
  is never accepted, and neither is a recent email or OAuth sign-in.
- **Google, Microsoft, Apple, GitHub:** no redirect to the provider as a check, because it can answer
  from its own open session without asking the person. A code to the verified email takes its place.
  Only the provider sign-in that creates the account counts as recent.
- Proofs are bound to the refresh family through a new `fid` claim in the access token. An older
  token gets `401 INVALID_TOKEN` on these routes, and both clients then refresh it by themselves.
- Stricter than asked: the session must still exist, so an access token that outlives sign-out cannot
  change sign-in methods. A passkey sign-in without user verification is not a recent sign-in.

## Changed older assertion

`passkey-totp-oauth.test.ts`, "enrolls TOTP": replaying the code on `POST /v1/auth/totp/verify` gave
`400 TOTP_REPLAYED`. No setup is open after confirmation, so the replay is now sent to
`DELETE /v1/auth/totp` and gives `400 TOTP_REPLAYED`. That route answered wrong codes with 401 before;
the web clients repeat a request after a 401, so the wrong code counted twice.

## Security review, second round

All 9 warnings and 5 infos of the review are fixed, and 2 findings of the review after that. Tests
were written first and failed on the old code, except the two for clearing counters: they were shown
to fail with the clearing taken out.

| Finding | Fix | Test |
|---|---|---|
| WR-01 | Provider sign-in counts only when it creates the account; no text recommends signing in again | `step-up-lifecycle.test.ts`, browser test |
| WR-02 | A proof is bound to its passkey or stored secret, checked at use and at the end | `step-up-lifecycle.test.ts` |
| WR-03, WR-04 | The setup keeps its check; storing and deleting name the checked secret | same, `authenticator.test.ts` (Postgres) |
| WR-05 | Limits per device, a higher one per account | `step-up-lifecycle.test.ts` |
| WR-06 | One Lua script counts and sets the end | `redis/stores.test.ts` (Redis) |
| WR-07, IN-04 | Closing or leaving clears the secret and cancels that one setup | browser tests, `step-up-lifecycle.test.ts` |
| WR-08, R2-02 | Mail server timeouts, longer client timeout, every sent code stays valid, field shown after a failure | `mailer.test.ts`, browser tests |
| WR-09 | Order written down below and in the spec | none |
| IN-01 | Owner email for administrator resets and provider linking | `step-up-lifecycle.test.ts` |
| IN-02 | Turning off needs a session that still exists | `step-up-lifecycle.test.ts` |
| IN-03, IN-05 | Late answers are ignored; a button when the browser wants a click | browser tests |
| R2-03 | A wrong code for turning off gives 400 and is sent once | `step-up-lifecycle.test.ts`, browser tests |

Limits count per device instead of per session, because signing out and in again on an approved
device gives a new session at once. Wrong codes: 10 per 15 minutes and 20 per day for a device, 100
per day for an account (0.006 % and 0.03 % chance a day). Someone who gets five devices approved can
still block codes for the account for a day.

## Deployment order

Relay first, then web. Roll back web first, then relay. New web with an old relay would switch off a
working authenticator when someone presses Replace. In between, a page still open from before shows
the relay's message for these changes, unless the person signed in within the last 10 minutes.

## Verification

- Relay against real Postgres 17 and Redis 7: 213 passed, 2 skipped (cases that exist only for
  Postgres or only for Redis, skipped for the memory version). Web unit: 1041 passed.
- `workspace-identity-check.a11y.spec.ts` runs both clients against the real relay code with a
  virtual passkey, and with axe: 11 passed.
- `pnpm run ci` on e44009d: exit 0, 9 suites. It leaves out the two browser suites.
- Full browser run on e44009d: 573 of 587 passed. 12 failures are the token-sheet screenshots that
  also fail on unchanged main. The other 2 (Orbit tune board, stacked undo toasts) passed when
  repeated; in one repeat another Orbit test (scenario switcher) failed once. These look intermittent
  and touch no sign-in code, but were not compared with main.

## Not done

- In the first round the relay code was written before its tests. With the check switched off, 21 of the 44 tests in
  `step-up.test.ts` fail.
- Not tested: real passkey hardware, Safari and Firefox, a real mail server.
- `/v1/devices/approve` and `/v1/devices/recover` also answer a wrong code with 401, so the workspace
  may send it twice. Unchanged from main.
- Other actions that need only a session were left as they are and are listed in the report.
