---
quick_id: 261224-sup
type: quick
description: Changing sign-in methods needs a fresh identity check
date: 2026-12-24
---

# Quick 261224-sup — Fresh identity check for sign-in changes

## Finding

`POST /v1/auth/totp/enroll` needs only a session and resets `verified_at`, so it switches a working
authenticator off at once. Passkeys are added and removed with a session alone, and the owner gets
no email. Someone with a stolen session or an unlocked laptop can make their access permanent.

## Tasks

1. **Session identity.** Put the refresh family into the access token as `fid`, with the same name
   and types as `feature/messenger`, so the two branches merge cleanly. Add a repository query that
   says whether a family is still signed in.
2. **Step-up module.** `services/relay/src/auth/step-up.ts`: a closed list of purposes, a check that
   is opened on the server, the methods passkey, authenticator, recovery code and email, and a proof
   that is single use, lasts 5 minutes and is bound to account, family and purpose. The result names
   the method and the passkey credential. Server callers can limit methods and credentials.
3. **Recent sign-in.** A complete sign-in writes a 10-minute marker for its family. A refresh never
   does. Email and provider sign-ins stop counting once a verified authenticator exists.
4. **Enforcement.** Passkey add and remove, authenticator start (first and replacement). A pending
   authenticator lives encrypted in the challenge store until it is confirmed, then one statement
   swaps it in.
5. **Owner notices, audit, limits.** Security email for each change, audit events that separate
   first setup, replacement, completed and abandoned, limits per account.
6. **Web.** One identity-check dialog in the workspace, the same steps in the Orbit alpha, which is
   still served at `/alpha/index.html`.
7. **Tests and docs.** Relay, Postgres, web unit and Playwright with axe; auth spec.

## Constraints

- No migration. Short-lived state goes into `ctx.challenges`.
- No purpose is added for the later feature on the other branch.

## Out of scope

- Other actions that need only a session. They are listed with severity in the summary.
