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
- `stillHolds(ctx, result)`: asks again before a later step of the same action.

Routes in `step-up-routes.ts`: `POST /v1/auth/step-up`, `/step-up/passkey/options`,
`/step-up/email/start`, `/step-up/verify`. New: `DELETE /v1/auth/totp/enroll`. Protected routes take
`stepUpProof` in the body. Web: `useStepUp()` and `StepUpDialog` in
`apps/web/src/workspace/auth/StepUpDialog.tsx`; `withIdentityCheck()` in the Alpha `onboarding.js`.

## Decisions

- **Email code with a passkey but no authenticator: accepted.** Email sign-in alone opens such an
  account today, so the check is as strong as a full sign-in. With a verified authenticator, email
  is never accepted, and neither is a recent email or OAuth sign-in.
- **Google, Microsoft, Apple, GitHub:** no redirect to the provider as a check, because it can answer
  from its own open session without asking the person. A code to the verified email, or a new sign-in,
  takes its place.
- Proofs are bound to the refresh family through a new `fid` claim in the access token. An older
  token gets `401 INVALID_TOKEN` on these routes, and both clients then refresh it by themselves.
- Stricter than asked: the session must still exist, so an access token that outlives sign-out cannot
  change sign-in methods. A passkey sign-in without user verification is not a recent sign-in.

## Changed older assertion

`passkey-totp-oauth.test.ts`, "enrolls TOTP": replaying the code on `POST /v1/auth/totp/verify` gave
`400 TOTP_REPLAYED`. No setup is open after confirmation, so the replay is now sent to
`DELETE /v1/auth/totp` and gives `401 TOTP_REPLAYED`.

## Verification

- Relay: 157 passed, 24 skipped; against a real Postgres 17: 180 passed, 1 skipped. Web unit: 1041 passed.
- `pnpm run ci`: exit 0, 9 suites. It leaves out the two browser suites, which were run by hand.
- Browser suites: 563 of 578 passed. Of the 15 failures, 12 are token-sheet screenshots that fail on
  unchanged main with the same pixel counts. The other 3 (notebook files, notebook, studio) passed
  when their files were run again on their own.
- `workspace-identity-check.a11y.spec.ts` runs both clients against the real relay code with a
  virtual passkey, and with axe.

## Not done

- The relay code was written before its tests. With the check switched off, 21 of the 44 tests in
  `step-up.test.ts` fail.
- Not tested: real passkey hardware, Safari and Firefox, a real mail server, real Redis.
- Other actions that need only a session were left as they are and are listed in the report.
