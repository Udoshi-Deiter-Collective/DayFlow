# DayFlow — Backend Authentication & User Management Specification

> **Document location:** `docs/AUTH-AND-USER-MANAGEMENT-SPEC.md`
> **Status:** Locked design specification (ready for implementation in `services/relay`)
> **Date:** 2026-12-16
> **Governing documents:** [DayFlow-PRD.md](DayFlow-PRD.md) (§12, §13, §14, §17, §18, Appendix C.1), [ADR-0005](adr/README.md#adr-0005), [ADR-0007](adr/README.md#adr-0007), [ADR-0008](adr/README.md#adr-0008), [ADR-0010](adr/README.md#adr-0010), [SECURITY.md](SECURITY.md), [SELF_HOSTING.md](SELF_HOSTING.md), [DESIGN.md](../DESIGN.md)

---

## 1. Purpose & Locked Architectural Decisions

This specification operationalizes the local-first Login screen and 5-step Simple/Advanced Onboarding flow (`apps/web/public/alpha/onboarding.js` and future Phase 5 React web client) with a production-grade, Apache-2.0 identity, session, device, and preference backend inside `services/relay`.

### Decisions Locked With Product Owner (2026-12-16)

| Area | Locked Choice | Rationale |
|---|---|---|
| **Runtime & datastore** | `services/relay` on **TypeScript + Fastify + Zod** (Node 24 LTS), **PostgreSQL 17** with raw versioned SQL migrations + `pg` (zero ORM), **Redis 7**, and **Mailpit** for local dev email | Matches [ADR-0005](adr/README.md#adr-0005) & [ADR-0010](adr/README.md#adr-0010); full transparency for Postgres RLS; zero native postinstall build scripts (`T-3`) |
| **Primary auth & recovery** | **Passkeys (WebAuthn / FIDO2)** first + **Passwordless Email Magic-Link / 6-digit OTP** + **TOTP** fallback (zero passwords, zero SMS 2FA) | Eliminates credential stuffing/breach-password risk (`T-8`) while giving every browser/device a clean passwordless bootstrap before registering a passkey |
| **Social OAuth (v1 slice)** | **Google, Microsoft, Apple, and GitHub OAuth 2.0 / OIDC** fully wired in the first slice, gated by optional env vars | Full consumer convenience on hosted cloud; zero required OAuth keys for self-hosters (`ADR-0010`) |
| **E2EE sync timing** | **Defer ADR-0007 E2EE key/recovery-code ceremony to M2**; ship identity, devices (`DF-141`), Postgres RLS, and server-side preferences now with M2 E2EE columns reserved | Keeps v1 onboarding calm and fast while guaranteeing forward-compatible schema for M2 Yjs + XChaCha20-Poly1305 E2EE sync |
| **Local-first posture** | **Continue locally without an account** remains first-class and 100% offline-capable | Preserves PRD §12.1 (*first value before first login*) and standalone offline alpha builds (`out/DayFlow-*-Alpha.html`) |

---

## 2. Non-Negotiable Security & Privacy Invariants

Every implementation PR against `services/relay` must uphold these gates from [SECURITY.md](SECURITY.md) and [PRD §17–18](DayFlow-PRD.md):

| Gate / Threat | Requirement | Enforced Mechanism |
|---|---|---|
| **T-1 (DB exfiltration)** | Compromising Postgres alone yields zero usable secrets or OAuth tokens | Per-account DEKs wrapped by `DAYFLOW_MASTER_KEY` (AES-256-GCM envelope encryption); refresh tokens, OTPs, and recovery codes stored as SHA-256/HMAC-SHA256 digests only |
| **T-3 (Supply chain)** | Zero `postinstall`/`install`/`prepare` scripts in runtime dependencies | Verified by `pnpm security:deps` (`scripts/check-no-postinstall.mjs`); use pure-JS packages (`fastify`, `pg`, `ioredis`, `jose`, `zod`, `@simplewebauthn/server`, `nodemailer`) and Node built-in `node:crypto` |
| **T-6 (Device theft)** | Instant remote revocation of lost or stolen devices | Device-bound refresh families; `DELETE /v1/devices/:id` revokes all active refresh families for that device immediately |
| **T-8 (Account takeover)** | Passkeys primary, TOTP fallback, **no SMS 2FA**, reuse detection | Rotating 30-day refresh tokens with `family_id`; replaying a rotated token revokes the entire family and logs a T0 `audit_events` alert |
| **T-9 / DF-141 (Coercion)** | Enrolling a second device requires confirmation on an existing approved device | New devices on accounts with ≥ 1 active device start `pending_approval` and cannot access preferences or connectors until approved |
| **DF-142 (Transparency)** | "What is this app collecting about me?" reachable without authentication | `GET /v1/privacy/manifest` is unauthenticated, plain-language (7th-grade level), and describes exact stored classes |
| **ADR-0008 (No warehouse)** | Relay never becomes a queryable signal history | Zero `signal` history tables in Postgres; only identity, devices, auth factors, audit log, and compact preferences/opaque sync blobs |
| **Payload hygiene** | No secrets, OTP codes, cookies, or request bodies ever logged | Fastify Pino redaction filter + mandatory canary-secret unit test asserting a known secret never reaches any log sink |
| **Tenant isolation** | Defense-in-depth beyond `WHERE account_id = $1` | Postgres **Row-Level Security (RLS)** enforced via `SET LOCAL app.current_account_id` inside every authenticated transaction using a non-DDL, `NOBYPASSRLS` runtime DB role (`dayflow_app`) |

---

## 3. Package Topology, Dependencies & Local Infrastructure

### 3.1 Workspace Layout (`services/relay/`)

```text
services/relay/
├── package.json                  # @dayflow/relay (Apache-2.0, ESM, Node >= 22.12 / 24 LTS)
├── tsconfig.json                 # extends ../../tsconfig.base.json
├── src/
│   ├── index.ts                  # entrypoint: strict env validation → Fastify boot
│   ├── config.ts                 # Zod env schema; fails loudly on missing/invalid secrets
│   ├── server.ts                 # buildServer(deps) factory for tests & runtime
│   ├── logger.ts                 # Pino with strict secret/header/cookie redaction
│   ├── db/
│   │   ├── pool.ts               # pg Pool + withAccountTx(accountId, fn) RLS wrapper
│   │   ├── migrate.ts            # forward-only, versioned, idempotent SQL runner
│   │   └── migrations/
│   │       └── 001_auth_and_users.sql
│   ├── redis/
│   │   └── client.ts             # ioredis client + typed challenge/OTP/rate-limit stores
│   ├── crypto/
│   │   ├── envelope.ts           # DAYFLOW_MASTER_KEY ↔ per-account DEK (AES-256-GCM)
│   │   ├── tokens.ts             # Ed25519/ES256 15-min access JWT (jose) + opaque refresh tokens
│   │   ├── totp.ts               # RFC 6238 TOTP (node:crypto HMAC-SHA1) + recovery codes
│   │   └── hash.ts               # HMAC-SHA256 token digests + timingSafeEqual helpers
│   ├── mail/
│   │   ├── mailer.ts             # SMTP (Mailpit in dev) + plain-text email templates
│   ├── auth/
│   │   ├── email.ts              # Magic-link + 6-digit OTP start/verify
│   │   ├── passkey.ts            # @simplewebauthn/server register & login ceremonies
│   │   ├── oauth.ts              # PKCE/OIDC handlers for Google, Microsoft, Apple, GitHub
│   │   ├── sessions.ts           # refresh rotation + family reuse revocation
│   │   └── devices.ts            # device registration, DF-141 approval, revocation
│   └── routes/
│       ├── health.ts             # GET /v1/health, GET /v1/privacy/manifest
│       ├── auth.ts               # /v1/auth/*
│       ├── devices.ts            # /v1/devices/*
│       ├── account.ts            # /v1/account/* (profile, export, delete, audit)
│       └── preferences.ts        # GET/PUT /v1/preferences (DF-TUNE-v1 + onboarding prefs)
└── test/
    ├── helpers.ts                # isolated Postgres schema / Redis prefix harness
    ├── auth-email.test.ts
    ├── auth-passkey.test.ts
    ├── auth-oauth.test.ts
    ├── sessions-reuse.test.ts
    ├── devices-wh141.test.ts
    ├── rls-isolation.test.ts
    ├── account-sovereignty.test.ts
    └── logger-canary.test.ts
```

### 3.2 Zero-Postinstall Runtime Dependencies

All runtime packages are pure JS/TS (passing `scripts/check-no-postinstall.mjs` without allowlist exemptions):
- `fastify`, `@fastify/cookie`, `@fastify/cors`, `@fastify/helmet`, `@fastify/rate-limit`
- `pg` (pure JS client; `@types/pg` in devDeps; **never** `pg-native`)
- `ioredis`
- `zod`
- `jose` (EdDSA/ES256 access JWTs + OIDC ID-token JWKS verification for Google/Apple)
- `@simplewebauthn/server`
- `nodemailer` (SMTP delivery to Mailpit locally or production transactional provider)
- `@dayflow/core` (`workspace:*` — reuses pure `DF-TUNE-v1` codec & `TuningProfile` validation)

### 3.3 Local Infrastructure (`deploy/docker/docker-compose.yml` & `.env.example`)

- **`postgres` (`postgres:17-alpine`)**: bound to compose network only (dev override exposes `127.0.0.1:5432`). Init script creates both `dayflow_migrator` (DDL owner) and `dayflow_app` (`NOSUPERUSER NOBYPASSRLS`, DML only).
- **`redis` (`redis:7-alpine`)**: bound to compose network only (dev override exposes `127.0.0.1:6379`), `--save ""` ephemeral challenge/rate-limit store.
- **`mailpit` (`axllent/mailpit`)** *(dev profile only)*: captures all magic-link / OTP emails locally on SMTP `:1025` with web inbox at `http://127.0.0.1:8025`.
- **`relay`**: Fastify bound to `DAYFLOW_RELAY_BIND` (default `127.0.0.1`), port `8787` (matching [SELF_HOSTING.md](SELF_HOSTING.md)).

### 3.4 Environment Variables (Strict Startup Validation via Zod)

| Variable | Required | Default | Purpose |
|---|:-:|---|---|
| `DAYFLOW_RELAY_BIND` | — | `127.0.0.1` | Bind address (in-app credential panel disabled if non-loopback) |
| `DAYFLOW_RELAY_PORT` | — | `8787` | HTTP listen port |
| `DAYFLOW_PUBLIC_URL` | ● | `http://127.0.0.1:8787` | Canonical origin for OAuth callbacks & magic links |
| `DAYFLOW_WEB_ORIGIN` | ● | `http://127.0.0.1:5173` | Primary web client origin for WebAuthn RP ID / redirects |
| `DAYFLOW_ALLOW_ORIGINS` | ● | `http://127.0.0.1:5173,http://127.0.0.1:4173` | Strict CORS allowlist (never `*` with credentials) |
| `DAYFLOW_TRUST_PROXY` | — | `0` | Reverse-proxy hop count for accurate client IP rate limiting |
| `DAYFLOW_MASTER_KEY` | ● | — | 32-byte base64url master key wrapping per-account DEKs (AES-256-GCM) |
| `DAYFLOW_JWT_PRIVATE_KEY` | ● | — | PKCS8 Ed25519 private key (PEM/base64) for 15-min access JWTs |
| `DAYFLOW_TOKEN_HMAC_KEY` | ● | — | 32-byte base64url key for hashing refresh tokens & OTP codes |
| `DATABASE_URL` | ● | — | Runtime Postgres URL using `dayflow_app` (non-DDL, `NOBYPASSRLS`) |
| `DATABASE_MIGRATE_URL` | ● (migrate) | — | Migration-only Postgres URL using `dayflow_migrator` |
| `REDIS_URL` | ● | — | Redis 7 connection URL |
| `SMTP_URL` | ● | `smtp://127.0.0.1:1025` | Transactional SMTP (`mailpit` in dev) |
| `SMTP_FROM` | ● | `DayFlow <no-reply@dayflow.local>` | Sender header for magic links & security notices |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | — | — | Enables Google OIDC sign-in when both are set |
| `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` | — | — | Enables GitHub OAuth sign-in when both are set |
| `MICROSOFT_CLIENT_ID` / `MICROSOFT_CLIENT_SECRET` | — | — | Enables Microsoft (Entra ID + personal account) OIDC sign-in when both are set |
| `MICROSOFT_TENANT` | — | `common` | `common` \| `organizations` \| `consumers` \| tenant GUID |
| `APPLE_CLIENT_ID` / `APPLE_TEAM_ID` / `APPLE_KEY_ID` / `APPLE_PRIVATE_KEY` | — | — | Enables Sign in with Apple when all four are set |

Startup refuses to boot if any required secret is missing, malformed, or shorter than 32 random bytes, naming the exact variable.

---

## 4. PostgreSQL 17 Schema, Roles & Row-Level Security

### 4.1 Role Separation

- **`dayflow_migrator`**: owns schema & runs `db/migrations/*.sql` during deploy/CI. Never used by the running HTTP server.
- **`dayflow_app`**: `LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`. Granted `SELECT, INSERT, UPDATE, DELETE` on application tables only. Every authenticated request wraps queries in:

```ts
export async function withAccountTx<T>(
  pool: Pool,
  accountId: string,
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT set_config('app.current_account_id', $1, true)", [accountId]);
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
```

### 4.2 Initial Migration (`001_auth_and_users.sql`)

```sql
CREATE EXTENSION IF NOT EXISTS citext;

-- 1. Accounts (identity root; zero signal data)
CREATE TABLE accounts (
  id                     TEXT PRIMARY KEY,              -- ULID
  email                  CITEXT NOT NULL UNIQUE,
  email_verified_at      TIMESTAMPTZ,
  display_name           TEXT NOT NULL DEFAULT '',
  wrapped_dek            BYTEA NOT NULL,                -- AES-256-GCM wrapped per-account DEK
  dek_key_version        INTEGER NOT NULL DEFAULT 1,
  -- Reserved for M2 ADR-0007 E2EE sync (null in v1)
  e2ee_enabled           BOOLEAN NOT NULL DEFAULT FALSE,
  e2ee_kdf_salt          BYTEA,
  e2ee_kdf_params        JSONB,
  -- 30-day self-service soft-delete grace window (PRD §17.3 #6)
  deletion_requested_at  TIMESTAMPTZ,
  deletion_scheduled_for TIMESTAMPTZ,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Federated OAuth identities (Google, Apple, GitHub)
CREATE TABLE auth_identities (
  id                 TEXT PRIMARY KEY,                  -- ULID
  account_id         TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  provider           TEXT NOT NULL CHECK (provider IN ('google', 'apple', 'github')),
  provider_subject   TEXT NOT NULL,                     -- immutable OIDC sub / GitHub user id
  provider_email     CITEXT,
  email_verified     BOOLEAN NOT NULL DEFAULT FALSE,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (provider, provider_subject)
);
CREATE INDEX auth_identities_account_ix ON auth_identities(account_id);

-- 3. WebAuthn Passkeys (primary auth factor)
CREATE TABLE passkey_credentials (
  id                 TEXT PRIMARY KEY,                  -- ULID
  account_id         TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  credential_id      TEXT NOT NULL UNIQUE,              -- base64url WebAuthn credential ID
  public_key         BYTEA NOT NULL,                    -- COSE public key bytes
  counter            BIGINT NOT NULL DEFAULT 0,
  device_type        TEXT NOT NULL,                     -- 'singleDevice' | 'multiDevice'
  backed_up          BOOLEAN NOT NULL DEFAULT FALSE,
  transports         TEXT[] NOT NULL DEFAULT '{}',
  label              TEXT NOT NULL DEFAULT 'Passkey',
  last_used_at       TIMESTAMPTZ,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX passkey_credentials_account_ix ON passkey_credentials(account_id);

-- 4. Optional TOTP fallback (zero SMS 2FA per PRD §17.2)
CREATE TABLE totp_factors (
  account_id         TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  encrypted_secret   BYTEA NOT NULL,                    -- encrypted with account DEK
  verified_at        TIMESTAMPTZ,
  recovery_hashes    TEXT[] NOT NULL DEFAULT '{}',      -- HMAC-SHA256 hashes of 8 single-use codes
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. Registered devices (enforces DF-141 second-device approval & T-6 revocation)
CREATE TABLE devices (
  id                    TEXT PRIMARY KEY,               -- ULID
  account_id            TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  label                 TEXT NOT NULL,                  -- e.g. "Chrome on Linux"
  platform              TEXT NOT NULL DEFAULT 'web',    -- 'web' | 'desktop' | 'ios' | 'android'
  approval_status       TEXT NOT NULL CHECK (approval_status IN ('approved', 'pending', 'revoked')),
  approved_by_device_id TEXT REFERENCES devices(id) ON DELETE SET NULL,
  approved_at           TIMESTAMPTZ,
  revoked_at            TIMESTAMPTZ,
  -- Reserved for M2 ADR-0007 per-device X25519 keypair
  e2ee_public_key       BYTEA,
  last_seen_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX devices_account_ix ON devices(account_id, approval_status);

-- 6. Rotating device-bound refresh sessions with family reuse detection
CREATE TABLE refresh_sessions (
  id                 TEXT PRIMARY KEY,                  -- ULID
  family_id          TEXT NOT NULL,                     -- shared across rotations for one login
  account_id         TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  device_id          TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  token_hash         TEXT NOT NULL UNIQUE,              -- HMAC-SHA256(token)
  expires_at         TIMESTAMPTZ NOT NULL,
  rotated_at         TIMESTAMPTZ,
  revoked_at         TIMESTAMPTZ,
  reuse_detected_at  TIMESTAMPTZ,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX refresh_sessions_family_ix ON refresh_sessions(family_id);
CREATE INDEX refresh_sessions_device_ix ON refresh_sessions(device_id) WHERE revoked_at IS NULL;

-- 7. Synced user tuning & onboarding preferences (compact metadata; M2 E2EE blob reserved)
CREATE TABLE account_preferences (
  account_id          TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  ui_mode             TEXT NOT NULL DEFAULT 'simple' CHECK (ui_mode IN ('simple', 'advanced')),
  tuning_code         TEXT NOT NULL DEFAULT 'DF-TUNE-v1::PRE-ORIENT::DEP-BRIEF::HL-72H::DIV-50::CAP-4::MG-0::ESS-0::STL-0',
  alert_preset        TEXT NOT NULL DEFAULT 'important' CHECK (alert_preset IN ('emergencies', 'important', 'keep_me_posted')),
  alert_limit         INTEGER NOT NULL DEFAULT 5 CHECK (alert_limit BETWEEN 1 AND 10),
  quiet_enabled       BOOLEAN NOT NULL DEFAULT TRUE,
  quiet_start         TEXT NOT NULL DEFAULT '22:00',
  quiet_end           TEXT NOT NULL DEFAULT '07:00',
  city                TEXT NOT NULL DEFAULT 'nyc',
  selected_interests  TEXT[] NOT NULL DEFAULT '{}',
  onboarding_done_at  TIMESTAMPTZ,
  -- Reserved for M2 ADR-0007 opaque Yjs E2EE snapshot
  e2ee_envelope_ver   INTEGER,
  sync_blob_v2        BYTEA,
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 8. Security audit log (feeds T0 account security alerts; zero raw payloads)
CREATE TABLE audit_events (
  id                 TEXT PRIMARY KEY,                  -- ULID
  account_id         TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  device_id          TEXT REFERENCES devices(id) ON DELETE SET NULL,
  event_type         TEXT NOT NULL,                     -- e.g. 'login.passkey', 'session.reuse_revoked', 'device.approved'
  ip_hash            TEXT,                              -- keyed daily hash, never raw IP long-term
  metadata           JSONB NOT NULL DEFAULT '{}',       -- strictly non-secret categorical metadata
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX audit_events_account_ix ON audit_events(account_id, created_at DESC);

-- Enable Row-Level Security on every tenant table (FORCE ensures table owners respect it too if misconfigured)
ALTER TABLE accounts             ENABLE ROW LEVEL SECURITY;
ALTER TABLE auth_identities      ENABLE ROW LEVEL SECURITY;
ALTER TABLE passkey_credentials  ENABLE ROW LEVEL SECURITY;
ALTER TABLE totp_factors         ENABLE ROW LEVEL SECURITY;
ALTER TABLE devices              ENABLE ROW LEVEL SECURITY;
ALTER TABLE refresh_sessions     ENABLE ROW LEVEL SECURITY;
ALTER TABLE account_preferences  ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_events         ENABLE ROW LEVEL SECURITY;

CREATE POLICY tenant_accounts ON accounts
  USING (id = current_setting('app.current_account_id', true));

CREATE POLICY tenant_auth_identities ON auth_identities
  USING (account_id = current_setting('app.current_account_id', true));

CREATE POLICY tenant_passkeys ON passkey_credentials
  USING (account_id = current_setting('app.current_account_id', true));

CREATE POLICY tenant_totp ON totp_factors
  USING (account_id = current_setting('app.current_account_id', true));

CREATE POLICY tenant_devices ON devices
  USING (account_id = current_setting('app.current_account_id', true));

CREATE POLICY tenant_refresh_sessions ON refresh_sessions
  USING (account_id = current_setting('app.current_account_id', true));

CREATE POLICY tenant_preferences ON account_preferences
  USING (account_id = current_setting('app.current_account_id', true));

CREATE POLICY tenant_audit ON audit_events
  USING (account_id = current_setting('app.current_account_id', true));
```

> **Pre-auth lookup note:** Unauthenticated auth lookup routes (finding an `account_id` from `email`, `credential_id`, `provider + provider_subject`, or `refresh_token_hash`) execute through tightly scoped `SECURITY DEFINER` Postgres lookup functions returning only minimal auth-routing columns (`account_id`, `credential_id`, etc.)—never granting `dayflow_app` blanket `BYPASSRLS`. Once `account_id` is resolved, all reads/writes execute inside `withAccountTx(pool, accountId, ...)` under full RLS.

---

## 5. Authentication, Session & Device Flows

### 5.1 Local-First Guest & Seamless Upgrade
1. Users clicking **Continue locally without an account** never touch `services/relay`. All state stays in browser storage / OPFS SQLite.
2. When a local user later signs in (via Email, Passkey, or OAuth) on Step 1 or from Account settings:
   - If the server account has `onboarding_done_at IS NULL`, the client uploads the user's existing local `DF-TUNE-v1` code, `uiMode`, `city`, `selectedInterests`, and alert contract to `PUT /v1/preferences` so zero prior local setup is lost.
   - If the server account already has saved preferences, the client offers a clean choice (*Keep this device's setup* vs. *Load your synced preferences*).

### 5.2 Passwordless Email Magic-Link & 6-Digit OTP
1. `POST /v1/auth/email/start` `{ email, deviceLabel }`:
   - Rate-limited: max 5/hour per email hash + 15/hour per IP (Redis progressive backoff).
   - Generates a cryptographically random 6-digit OTP **and** a 256-bit magic-link token; stores `HMAC(otp)` and `HMAC(linkToken)` in Redis with **10-minute TTL** and `attempts = 0` (max 5 failed attempts deletes the challenge).
   - Always returns `202 Accepted` `{ challengeId, expiresInSeconds: 600 }` regardless of whether the email already exists (anti-enumeration).
   - Sends one plain-text email containing the 6-digit code and clickable link (`${DAYFLOW_WEB_ORIGIN}/alpha/index.html#welcome?token=...`). In local dev, Mailpit displays it immediately at `http://127.0.0.1:8025`.
2. `POST /v1/auth/email/verify` `{ challengeId, code }` or `{ token }`:
   - Constant-time HMAC verification; deletes Redis challenge on success (single-use).
   - Creates `accounts` row (with wrapped DEK) if new, or loads existing account; sets `email_verified_at = NOW()`.
   - Runs **Device Enrollment Gate (§5.6)** and issues access JWT + rotating HttpOnly refresh cookie.
   - If the account has zero passkeys on this device, response includes `suggestPasskeyUpgrade: true` so the UI offers a one-click Passkey upgrade prompt.

### 5.3 Passkeys (WebAuthn / FIDO2 — Primary Factor)
Powered by `@simplewebauthn/server`:
- **Registration (authenticated, approved device):**
  1. `POST /v1/auth/passkey/register/options` → generates WebAuthn challenge stored in Redis (`5-min TTL`, scoped to the account and its refresh family); needs a fresh identity check (§5.8), `userVerification: 'preferred'`, `residentKey: 'preferred'`, `excludeCredentials` populated from `passkey_credentials`.
  2. `POST /v1/auth/passkey/register/verify` → verifies attestation, origin (`DAYFLOW_WEB_ORIGIN`), RP ID, inserts into `passkey_credentials`, writes `passkey.added` audit event, emails the owner.
- **Login (unauthenticated, discoverable or email-hinted):**
  1. `POST /v1/auth/passkey/login/options` `{ email? }` → returns challenge (`Redis 5-min TTL`) + optional `allowCredentials`.
  2. `POST /v1/auth/passkey/login/verify` → verifies assertion signature, checks `newCounter > storedCounter` (when non-zero; anomaly logs `passkey.counter_anomaly` and rejects), runs **Device Enrollment Gate (§5.6)**, issues session tokens.

### 5.4 Social OAuth 2.0 / OIDC (Google, Microsoft, Apple, GitHub)
- `GET /v1/auth/providers` returns `{ email: true, passkey: true, oauth: { google: boolean, microsoft: boolean, apple: boolean, github: boolean } }` based strictly on configured env vars. Self-hosters without OAuth keys still get a clean, working UI with zero dead buttons.
- **Start:** `GET /v1/auth/oauth/:provider/start` generates `state` (256-bit), `nonce`, and PKCE `code_verifier` stored in Redis (`10-min TTL`), bound to a short-lived `HttpOnly SameSite=Lax` cookie (`df_oauth_state`), then redirects to provider:
  - **Google:** OIDC (`openid email profile`), PKCE S256, verifies ID token via Google JWKS (`jose`), requires `email_verified === true`.
  - **Apple:** OIDC (`name email`, `response_mode=form_post`), dynamically signs ES256 `client_secret` JWT from `APPLE_PRIVATE_KEY`, verifies ID token via Apple JWKS, honors Apple Private Relay emails cleanly.
  - **Microsoft:** OIDC v2.0 (`openid email profile`, tenant from `MICROSOFT_TENANT`), PKCE S256, verifies ID token via the Microsoft JWKS. The issuer must equal `https://login.microsoftonline.com/{tid}/v2.0` and match the configured tenant restriction. To defend against **nOAuth**, the `email` claim is treated as verified only for personal accounts (consumer tenant `9188040d-6c67-4c5b-b112-36a304b66dad`) or when the `xms_edov` optional claim is true. `preferred_username` is never used. Identity is keyed on the pairwise `sub`. Migration `002_microsoft_oauth_provider.sql` widens the `auth_identities.provider` CHECK.
  - **GitHub:** OAuth 2.0 (`read:user user:email`), PKCE, fetches `/user` + `/user/emails` and selects the primary `verified: true` email.
- **Account-linking rule (anti-pre-hijacking):**
  - Look up `(provider, provider_subject)` first.
  - If not found, link to an existing `accounts` row by `email` **ONLY IF** both the provider asserts `email_verified === true` AND the existing account has `email_verified_at IS NOT NULL`. Otherwise create a new account or require explicit verified-email confirmation.
- **Callback handoff:** Exchanges code server-side, creates/approves device session, sets `df_refresh` cookie, and redirects to `${DAYFLOW_WEB_ORIGIN}/alpha/index.html#welcome?oauth=ok` (never placing tokens in URL fragments or query strings!).

### 5.5 TOTP Fallback (Zero SMS 2FA)
- Optional second factor / device-recovery factor for users who want an authenticator app alongside passkeys.
- `POST /v1/auth/totp/enroll` needs a fresh identity check (§5.8), for a first authenticator too. It generates a 160-bit RFC 6238 secret and returns the `otpauth://totp/DayFlow:...` URI + 8 single-use recovery codes. Secret and recovery hashes wait in Redis for 15 minutes, encrypted with the account's DEK and bound to the account and refresh family. **The database, and any authenticator already in use, do not change yet.** The answer names the setup (`setupId`); `DELETE /v1/auth/totp/enroll` `{ setupId }` cancels that one and no other. Both clients send it, and take the secret off the page, when the panel is closed or the page is left.
- `POST /v1/auth/totp/verify` confirms the first 6-digit code (`±1` 30-second window, replay-blocked in Redis for 90s) and stores the new factor in one statement, which only succeeds if the check that allowed the setup still holds (§5.8) and the authenticator is still the one the setup started from. Otherwise, also after an authenticator was turned off or reset by an administrator, the answer is `409 TOTP_CHANGED`. `DELETE /v1/auth/totp` removes only the authenticator whose code it checked, and answers a wrong code with `400`, because clients refresh and repeat after a `401`.
- Audit: `totp.enrollment_started` (`kind: first | replacement`, `setupId`), then `totp.enabled` or `totp.replaced`, or `totp.enrollment_abandoned` (`reason: cancelled | restarted | changed`). A setup that just runs out has no closing event.

### 5.6 Token Lifecycle & Refresh Reuse Detection (PRD §17.2)
- **Access token (`15 minutes`):** EdDSA (Ed25519) JWT signed by `DAYFLOW_JWT_PRIVATE_KEY` carrying `{ sub: accountId, did: deviceId, fid: refreshFamilyId, apv: approvalStatus, iat, exp, jti }`. Delivered in response body (held in memory by SPA, never `localStorage`!) or `HttpOnly` cookie.
- **Refresh token (`30 days`):** 256-bit random opaque token stored in an `HttpOnly; Secure; SameSite=Lax; Path=/v1/auth` cookie (`df_refresh`). Database stores only `HMAC(token)`, `family_id`, and `device_id`.
- **Rotation (`POST /v1/auth/refresh`):**
  - If token hash is valid and `rotated_at IS NULL` and `revoked_at IS NULL` and device is not revoked → atomically mark old row `rotated_at = NOW()`, insert new row with same `family_id`, issue fresh 15-min access JWT + new `df_refresh` cookie.
  - **Reuse detection:** If token hash matches a row where `rotated_at IS NOT NULL` → **token theft suspected**. Immediately set `revoked_at = NOW(), reuse_detected_at = NOW()` on **every** row sharing that `family_id`, write a `session.reuse_detected` audit event, email the user a security alert, and return `401 Unauthorized` clearing the cookie.

### 5.7 Second-Device Enrollment Confirmation (`DF-141` / PRD §18.2)
To prevent silent account takeover or coercive installs (`T-8`, `T-9`):
1. **First device on a new account:** Automatically `approval_status = 'approved'`, `approved_at = NOW()`.
2. **Any subsequent new device (when account already has ≥ 1 approved device):**
   - Created with `approval_status = 'pending'`.
   - Server generates a 6-digit / 6-word enrollment code stored in Redis (`10-min TTL`, linked to `pending_device_id`) and returns `{ deviceStatus: 'pending_approval', deviceId, verificationCode }` to the new device.
   - A pending device's access token (`apv: 'pending'`) is **strictly restricted** to `GET /v1/devices/status` and `POST /v1/auth/logout`—it cannot read or mutate `/v1/preferences`, `/v1/account/export`, or future connectors.
   - On an **already-approved device**, the user opens **Account & Devices** (or follows the security notice), sees `"New device requesting access: Chrome on macOS"`, enters or confirms the matching verification code, and calls `POST /v1/devices/approve` `{ deviceId, verificationCode }`.
   - **Last-device-lost recovery path:** If the user has lost all previously approved devices, they may self-approve a new device by passing **two independent factors** (verified email OTP **plus** a synced Passkey or TOTP recovery code), which immediately emails an account-security alert (`device.recovery_approved`) and logs an audit event.

### 5.8 Fresh Identity Check Before Sign-In Methods Change
A session alone, stolen or on an unlocked laptop, must not be able to make access permanent. Adding a passkey, removing a passkey, and starting or replacing an authenticator therefore need a proof (`stepUpProof` in the body); without one the relay answers `403 STEP_UP_REQUIRED`. Code: `services/relay/src/auth/step-up.ts`; the purposes are the list `STEP_UP_PURPOSES` there.
1. `POST /v1/auth/step-up` `{ purpose }` returns `{ checkId, purpose, methods, email, expiresInSeconds }`.
2. The person answers with a **passkey** (user verification required), an **authenticator code**, a **recovery code** (used up), or a **code by email**. Email counts only while email sign-in alone opens the account: never once a verified authenticator exists. A passkey does not rule email out, because email sign-in opens such an account too.
3. `POST /v1/auth/step-up/verify` returns `{ proof, expiresInSeconds }`. A proof works once, for 5 minutes, for one account, refresh family and purpose. It is consumed atomically.
- **What a proof rests on:** it is worth something only while that is still there, asked again when it is used and at the end of a longer action. A removed passkey ends its proofs. A replaced or removed authenticator ends those of its codes. A recovery code proof also ends when another recovery code is used. An email proof ends when an authenticator is confirmed.
- **Recent sign-in:** a complete sign-in in the same refresh family within 10 minutes counts instead. A token refresh never does, nor does email once an authenticator exists. OAuth counts only for the sign-in that creates the account.
- **OAuth-only accounts:** a redirect to the provider is not accepted as a check, because the provider may answer from its own open session without asking the person. Signing out and in again does not help either. They use a code to the verified email. If email sign-in is switched off, they can add a passkey or an authenticator only in the first 10 minutes after the account was created.
- **Notices:** every change emails the owner, also when an administrator resets a method or a provider is linked to an existing account. A failed email is logged and never blocks.
- **Limits:** counted per device, so that a thief on one device cannot use up what the owner needs on another, with a higher limit for the account. Wrong codes: 10 per 15 minutes and 20 per day for a device, 100 per day for an account. An authenticator accepts 3 of 1,000,000 codes at a time, so that is a chance of 0.006 % and 0.03 % a day. Correct codes do not count. Codes by email: 5 per hour for a device, 15 for an account. Revoking a device clears its counters; only an administrator (device revoke or authenticator reset) clears those of the account, because any session can revoke devices.
- **Slow mail:** the relay gives its mail server up to 40 seconds and the clients wait 45. Every code sent for a check stays valid until the check ends, so a new code never makes an earlier one useless. When sending fails (`503`) or gives no answer, the clients still show the field for the code, because the email may arrive later.
- **No usable method:** the person is told to ask whoever runs the server to turn on sign-in by email. There is no bypass.
- **Deployment order:** relay first, then web. Roll back web first, then relay. New web with an old relay would switch off a working authenticator when someone replaces it. In between, a page that is still open from before shows the relay's message for these changes (confirm that it is you, reload the page), unless the person signed in within the last 10 minutes. Everything else keeps working.

---

## 6. REST API Contract (`/v1/*`)

All request/response bodies are strictly validated with Zod. Error responses follow a single shape: `{ error: { code: string, message: string, retryAfterSeconds?: number } }`.

| Endpoint | Auth | Rate Limit | Purpose |
|---|---|---|---|
| `GET /v1/health` | Public | 60/min/IP | Liveness + Postgres/Redis readiness |
| `GET /v1/privacy/manifest` | **Public (`DF-142`)** | 60/min/IP | Plain-language (7th-grade) JSON describing exact stored fields & zero-signal guarantee |
| `GET /v1/auth/providers` | Public | 60/min/IP | Returns enabled auth methods (`email`, `passkey`, `oauth.{google,microsoft,apple,github}`) |
| `POST /v1/auth/email/start` | Public | 5/hr/email, 15/hr/IP | Sends magic-link + 6-digit OTP email |
| `POST /v1/auth/email/verify` | Public | 10/15m/IP | Verifies OTP or magic-link token; issues session or pending-device challenge |
| `POST /v1/auth/passkey/login/options` | Public | 20/15m/IP | Starts WebAuthn login ceremony |
| `POST /v1/auth/passkey/login/verify` | Public | 20/15m/IP | Verifies WebAuthn assertion; issues session or pending-device challenge |
| `GET /v1/auth/oauth/:provider/start` | Public | 20/15m/IP | Starts PKCE/OIDC flow (`google` \| `microsoft` \| `apple` \| `github`) |
| `GET`/`POST /v1/auth/oauth/:provider/callback` | Public | 20/15m/IP | Completes OAuth callback (`POST` required for Apple `form_post`) |
| `POST /v1/auth/refresh` | `df_refresh` cookie | 30/15m/IP | Rotates refresh token + returns fresh 15-min access JWT (reuse revokes family) |
| `POST /v1/auth/logout` | Cookie / Bearer | 30/15m/IP | Revokes current refresh family and clears `df_refresh` cookie |
| `POST /v1/auth/passkey/register/options` | Approved JWT | 10/hr/account | Starts WebAuthn registration for a new passkey (§5.8 proof) |
| `POST /v1/auth/passkey/register/verify` | Approved JWT | 10/hr/account | Stores verified passkey credential |
| `DELETE /v1/auth/passkeys/:id` | Approved JWT | 10/hr/account | Removes a passkey (§5.8 proof; blocked if it would leave zero verified factors) |
| `POST /v1/auth/step-up` | Approved JWT | 40/15m/device, 200/15m/account | Opens a fresh identity check for one purpose |
| `POST /v1/auth/step-up/passkey/options` | Approved JWT | 20/15m/device, 100/15m/account | Passkey challenge for that check |
| `POST /v1/auth/step-up/email/start` | Approved JWT | 5/hr/device, 15/hr/account | Emails a code for that check |
| `POST /v1/auth/step-up/verify` | Approved JWT | 10/15m + 20/day/device, 100/day/account | Checks the answer; returns a single-use proof |
| `POST /v1/auth/totp/enroll` | Approved JWT | 10/hr | Starts authenticator setup (§5.8 proof) |
| `DELETE /v1/auth/totp/enroll` | Approved JWT | 20/hr | Cancels an unconfirmed setup |
| `POST /v1/auth/totp/verify` | Approved JWT | 10/15m/device | Activates TOTP factor |
| `DELETE /v1/auth/totp` | Approved JWT | 5/hr/account | Disables TOTP after fresh verification |
| `GET /v1/devices` | Approved JWT | 60/min/account | Lists approved & pending devices with `lastSeenAt` and `isCurrent` |
| `GET /v1/devices/status` | Pending or Approved JWT | 30/min/device | Lets a newly enrolled pending device poll approval status |
| `POST /v1/devices/approve` | Approved JWT | 10/15m/account | Confirms a pending device via matching verification code (`DF-141`) |
| `DELETE /v1/devices/:id` | Approved JWT | 20/hr/account | Remotely revokes device & kills all its active refresh families (`T-6`) |
| `GET /v1/account` | Approved JWT | 60/min/account | Returns account profile, linked OAuth providers, passkey list, TOTP status, deletion status |
| `PATCH /v1/account` | Approved JWT | 20/hr/account | Updates `displayName` (email change requires verified OTP on new address) |
| `GET /v1/account/audit` | Approved JWT | 30/min/account | Recent security events (last 50 logins, passkeys, device approvals/revocations) |
| `POST /v1/account/export` | Approved JWT | 3/day/account | Downloads full JSON export of account, devices, preferences, and audit history |
| `DELETE /v1/account` | Approved JWT | 3/day/account | Initiates 30-day soft-delete grace window + sends confirmation email |
| `POST /v1/account/delete/cancel` | Approved JWT | 5/day/account | Cancels pending deletion during 30-day grace window |
| `GET /v1/preferences` | Approved JWT | 60/min/account | Returns synced `DF-TUNE-v1` code, `uiMode`, alert contract, city, selected interests |
| `PUT /v1/preferences` | Approved JWT | 60/min/account | Validates (`@dayflow/core` codec) and saves synced preferences |

---

## 7. Frontend Integration Contract

### 7.1 Orbit Alpha (`apps/web/public/alpha/onboarding.js`) & Phase 5 React Client

1. **Relay discovery & offline resilience:**
   - Vite dev server proxies `/v1/*` to `http://127.0.0.1:8787` (configurable via `VITE_RELAY_URL`).
   - On entering `#welcome`, the client calls `GET /v1/auth/providers` with a short timeout (`1500 ms`):
     - **Relay reachable:** Shows real Email OTP/Magic-Link, real Passkey (`navigator.credentials`), and only the OAuth provider buttons returned as `true` by the server.
     - **Relay unreachable / offline HTML export (`file:`):** Automatically keeps **"Continue locally without an account"** active and states plainly *"Offline mode — sign-in requires a connected DayFlow relay."* Zero broken buttons, zero unhandled errors.
2. **Account & Devices Management Surface:**
   - Clicking the signed-in user badge in the masthead opens an **Account & Devices** panel (wide Emberline modal/page matching Tune Board) with four clear sections:
     - **Profile & Passkeys:** Display name, linked email/OAuth accounts, **Add passkey on this device**, TOTP fallback toggle.
     - **Devices (`DF-141`):** Approve pending new devices by code, revoke lost devices in one click.
     - **Security log:** Recent sign-ins and device events.
     - **Data sovereignty:** **What is this app collecting?** (`DF-142`), **Export all data (.json)**, **Sign out**, and **Delete account (30-day grace)**.

---

## 8. M2 E2EE Forward-Compatibility Plan (ADR-0007)

Because E2EE key derivation is deliberately deferred to M2 while schema slots ship now, upgrading an account to zero-knowledge E2EE in M2 requires **zero breaking migrations**:

1. Client derives a 256-bit root key from the user's passphrase via **Argon2id** (`m=64 MiB, t=3, p=4`) using `accounts.e2ee_kdf_salt`, generates a recovery code, and requires explicit user confirmation before enabling `accounts.e2ee_enabled = TRUE`.
2. Each approved device uploads its **X25519** public key to `devices.e2ee_public_key`; the existing `DF-141` approval flow extends naturally to verify the 6-word public-key fingerprint between devices.
3. `account_preferences.sync_blob_v2` stores opaque **XChaCha20-Poly1305** encrypted Yjs updates; plaintext server preference columns are cleared upon E2EE activation.

---

## 9. Implementation Slices & Verification Gates

Recommended delivery in 5 focused, independently testable slices:

| Slice | Deliverable | Required Gate / Test |
|---|---|---|
| **Slice 1: Foundation** | `services/relay` package, `deploy/docker/docker-compose.yml` (Postgres 17 + Redis 7 + Mailpit), `.env.example`, strict Zod config, Pino redacting logger, SQL migrator + `001_auth_and_users.sql`, `/v1/health`, `/v1/privacy/manifest` | `pnpm security:deps` (0 postinstall scripts), `pnpm typecheck`, `pnpm boundaries`, startup-fail test on missing secret, logger canary-secret test, RLS cross-tenant isolation test |
| **Slice 2: Passwordless Email & Sessions** | Email magic-link + 6-digit OTP (`Mailpit` verified), 15-min Ed25519 access JWT, rotating HttpOnly refresh cookies with reuse family revocation, Redis progressive rate limits | Integration tests for OTP expiry/max-attempts, refresh rotation, and **reuse-detection family revocation** |
| **Slice 3: Passkeys, TOTP & OAuth** | `@simplewebauthn/server` register/login, RFC 6238 TOTP + recovery codes (DEK-encrypted), Google + Apple + GitHub OAuth PKCE/OIDC handlers + `/v1/auth/providers` | Passkey ceremony + sign-count replay test, TOTP replay-block test, OAuth unverified-email anti-hijacking test |
| **Slice 4: Devices (`DF-141`) & User Management** | Device registration/approval/revocation (`/v1/devices/*`), account profile/audit/export/30-day soft delete (`/v1/account/*`), synced `/v1/preferences` validated against `@dayflow/core` | Second-device pending gate test (`DF-141`), remote revocation kill-session test (`T-6`), full JSON export & soft-delete grace/cancel test |
| **Slice 5: Client Wiring & E2E** | Connect [onboarding.js](../apps/web/public/alpha/onboarding.js) + shared typed auth client to `/v1/*` with offline fallback, build **Account & Devices** panel, Vite `/v1` proxy | Full Playwright E2E against live local relay + Mailpit (email OTP signup → onboarding → reload session persistence → logout → offline local mode still green) |
