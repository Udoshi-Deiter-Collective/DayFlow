---
quick_id: 261217-2ss
status: complete (code uncommitted, not deployed)
date: 2026-12-17
---

# Quick 261217-2ss — Microsoft sign-in summary

## Outcome

Google, Microsoft and Apple sign-in are all built. Each one turns on when its
credentials are in `.env`. Google and Apple already had full code paths, so they
needed only credentials. Microsoft was added end to end.

## Changes

- `services/relay/src/config.ts`: added `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET`
  and `MICROSOFT_TENANT` (default `common`, validated). Credentials are all-or-nothing and
  the secret is redacted from logs.
- `services/relay/src/auth/oauth.ts`: added `exchangeMicrosoftCode`, which uses the v2.0
  token endpoint with PKCE and a nonce and verifies tokens through the JWKS. Also added the
  authorize URL, the callback branch, and `checkMicrosoftIdTokenClaims`, which checks that
  the issuer matches the tid, enforces the tenant pin, and applies the nOAuth email rule.
  The unverified-email message is specific to Microsoft.
- `services/relay/src/db/migrations/002_microsoft_oauth_provider.sql`: widens the
  `auth_identities.provider` CHECK. Verified on a scratch PG17 database.
- `services/relay/src/db/repository.ts`, `routes/health.ts`: added the `microsoft` provider
  name and the `/v1/auth/providers` flag.
- `apps/web/public/alpha/onboarding.js`, `orbit.css`: added the Microsoft button and label.
  The provider grid now sizes its columns to the enabled-provider count, so 4 providers
  sit 2×2.
- Tests: `microsoft-claims.test.ts` (new), the Microsoft flow and nOAuth refusal in
  `passkey-totp-oauth.test.ts`, the config tests, and the providers shape in `server.test.ts`.
- Docs: `.env.example`, `docs/SELF_HOSTING.md` (provider setup table), and
  `docs/AUTH-AND-USER-MANAGEMENT-SPEC.md`.

## Verification

- Relay vitest: 37 passed, 1 skipped (30 before this change).
- Biome is clean on the touched files.
- Relay tsc has one error, in `email-sessions.test.ts` (`findLast`). It comes from the
  existing uncommitted Phase-5 body, not from this task.

## Not done

- No commit. The touched files already carry the uncommitted Phase-5 body (see STATE
  blockers), and the new code depends on it, so committing only these hunks would leave
  HEAD inconsistent.
- Not deployed. Going live needs `.env` credentials, migration 002 on the prod database, a
  relay restart, and a rebuild of the web dist.
