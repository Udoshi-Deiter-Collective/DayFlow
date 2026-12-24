# Phase 1: Homeserver & Sessions - Research

**Researched:** 2026-12-24
**Domain:** Closed Synapse v1.167.1, relay-brokered JWT sign-in, fail-closed spam checker
**Confidence:** HIGH for Synapse and relay behavior; MEDIUM for the proxy allowlist

Verification tags: `[EXP]` experiment in the pinned image (Compose project `dayflow-messenger-test`, since removed); `[SRC]` Synapse source copied out of that image (paths relative to `synapse/`); `[REPO]` this worktree (paths relative to `services/relay/src/`); `[DOC]` official docs; `[ASSUMED]` not verified.

## Summary

The design in D-01 to D-20 works on the pinned image. Login flows with password off and JWT on, refresh tokens, device deletion, spam-checker denial on timeout and on an unreachable policy service were all exercised.

The open credential question has a better answer than the three listed: **no admin credential at all**. The relay already holds the JWT key. To end a Matrix session it logs in as that user with the target `device_id` and calls `POST /_matrix/client/v3/logout` with the returned token. That deletes exactly that device with its access and refresh tokens. A server-admin token would be worse than unnecessary: admins bypass the spam checker.

Three things will break a naive plan: `${VAR:?}` in a profile service breaks the existing Compose file; default `rc_login` allows five relay sign-ins and then returns 429; and this host's umask (0007) makes bind-mounted module files unreadable by Synapse (uid 991).

**Primary recommendation:** revoke by JWT login plus `/logout`; capture revocations with Postgres triggers into a pending table with no foreign keys; give every new Matrix session after a revocation a new random device ID; do not add `DAYFLOW_MATRIX_ADMIN_TOKEN`.

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions
#### Environment and safety
- **D-01:** Work only in `/home/smudoshi/Github/UDC/DayFlow-messenger` on `feature/messenger`. Never edit, build in, or switch branches in `/home/smudoshi/Github/UDC/DayFlow`: production runs from it.
- **D-02:** Never touch running containers `dayflow-postgres-1`, `dayflow-redis-1`, `dayflow-mailpit-1`, their volumes, or ports 8787, 4180, 15432, 16379, 11025, 18025. Integration tests use a separate Compose project name (`dayflow-messenger-test`), other loopback ports, and throwaway volumes. Tear down only that project.
- **D-03:** No push, no deploy, no Apache or systemd change on the host. Proxy rules are written as repository files only.

#### Homeserver
- **D-04:** `matrixdotorg/synapse:v1.167.1@sha256:7349ce7195d8154b9aa1ba683cbae695d94b8eae172819bd3b372b94f2eb0550`, unmodified, in `deploy/docker/docker-compose.yml` under the profile `messenger`, bound to loopback. Its own Postgres container and volume (Synapse needs C collation), never the relay's database.
- **D-05:** Closed configuration: no federation listener or whitelist entries, no registration, no password login, no guest access, no public rooms, no user directory search, no link previews, encryption on by default for all rooms, presence off, 100 MB uploads, refreshable access tokens of 15 minutes. No telemetry (`report_stats: false`).
- **D-06:** Configuration is rendered from environment values at container start or by a script. No secret is committed. Server name defaults to `localhost` for development; the production name is a human decision (H-2) and must be set explicitly.

#### Relay
- **D-07:** Settings, all optional unless the flag is on: `DAYFLOW_MESSENGER_ENABLED` (0/1, default 0), `DAYFLOW_MATRIX_SERVER_NAME`, `DAYFLOW_MATRIX_PUBLIC_URL`, `DAYFLOW_MATRIX_INTERNAL_URL`, `DAYFLOW_MATRIX_JWT_PRIVATE_KEY` (Ed25519, dedicated), `DAYFLOW_MATRIX_ADMIN_TOKEN` or an equivalent least-privilege mechanism chosen in research, `DAYFLOW_MATRIX_POLICY_SECRET`. Flag on with any missing or malformed value: refuse to boot and name the variable. All secrets join `secretValuesForRedaction`. The messenger key must differ from `DAYFLOW_JWT_PRIVATE_KEY`; refuse to boot if equal.
- **D-08:** Endpoints: `GET /v1/messenger/status`, `POST /v1/messenger/session`, `DELETE /v1/messenger/session`. Use the existing `authenticateRequest` with `allowPending: false`, Zod, the existing error envelope and rate limiter. Flag off: status reports `available: false`; the others return 404.
- **D-09:** The relay signs a 60-second EdDSA JWT (`iss`, `aud`, `sub`, `iat`, `nbf`, `exp`) and exchanges it with Synapse `/login` (`org.matrix.login.jwt`) itself. The JWT is never returned to the browser. The response carries homeserver URL, user ID, device ID, access token, refresh token, expiry. `Cache-Control: no-store`.
- **D-10:** Localpart and Matrix device ID are random (at least 128 bits for the localpart, lowercase, no ULIDs, no email, no display name). Mapped in migration `007_messenger.sql` with RLS, policies and `dayflow_app` grants in the style of 006. Display name is not sent to Synapse in this phase.
- **D-11:** Revoking a device, starting account deletion, and signing out end the Matrix session. The revocation is written to a pending table in the same step, attempted at once, and retried with backoff by a worker until Synapse confirms. Revocation of the DayFlow device never fails because Synapse is down. Target: 60 seconds once Synapse is reachable.
- **D-12:** Dependency injection like the other routes (`options.<x>Fetch`), a memory store for unit tests and a Postgres store for production. No new runtime dependency unless research shows it is unavoidable; `jose` and `fetch` cover this.
- **D-13:** No token, JWT, localpart-to-account mapping or invite data in logs. Extend the redaction canary test.

#### Policy module
- **D-14:** Python module in `deploy/synapse/dayflow_policy/`, AGPL-3.0 with its own LICENSE and a README explaining why. Implements `user_may_invite`, `user_may_create_room`, `user_may_join_room`, `user_may_create_room_alias`, `user_may_publish_room`, `user_may_send_3pid_invite`.
- **D-15:** It calls `POST /v1/internal/messenger/policy` on the relay with a shared secret (constant-time check) and a 2-second timeout. Only an explicit `{"allow": true}` allows. Timeout, non-200, malformed body: deny. The relay endpoint denies everything in Phase 1 and is refused at the public proxy.
- **D-16:** Python type hints and tests runnable inside the pinned Synapse image, so no host Python packages are needed.

#### Proxy
- **D-17:** `deploy/apache/matrix.dayflow.my.conf.example` allows only the `/_matrix/client/` and `/_matrix/media/` paths a client needs, and blocks `/login`, `/register`, `/_synapse/admin`, federation and key-server paths in every API version. `/v1/internal/` is blocked for the relay host in an example snippet; do not edit the live vhost files.
- **D-18:** Because the proxy is not in the test stack, public login must also be useless on its own: no login flow other than JWT is offered by Synapse, and the JWT key exists only in the relay.

#### Testing
- **D-19:** Test first. Unit tests join `pnpm test:relay`. The real-Synapse suite is opt-in: `pnpm test:messenger:integration` starts and removes its own Compose project; it must not run in, or slow, the default suites. At least 80% branch coverage on new relay files.
- **D-20:** Existing tests pass unchanged with the flag off. Gates before each commit: `pnpm lint`, `pnpm typecheck`, `pnpm boundaries`, `pnpm test:relay`.

### Claude's Discretion
File split inside `services/relay/src/messenger/`, retry timings, script names, exact error codes.

### Deferred Ideas (OUT OF SCOPE)
Contacts, age band, blocks, reports (Phase 2); any web code (Phase 3); LiveKit (Phase 6); Matrix Authentication Service; production host rollout (Phase 8).
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research support |
|----|-------------|------------------|
| MSG-151 | Sign-in only through the relay, from an approved device | Findings 1, 2, 8 |
| MSG-152 | Revocation ends the session within 60 s | Findings 1, 7 |
| MSG-153 | Identifiers reveal nothing | Random localpart and device ID; findings 1, 7 |
| MSG-154 | Federation, public rooms, directory, link previews off | Findings 2, 6 |
| MSG-157 | Policy checks fail closed | Findings 4, 5 |
</phase_requirements>

## Project Constraints (from CLAUDE.md)

- Strict TypeScript, no `any`, named exports only, Zod at boundaries, parameterized SQL, immutable patterns, files under 800 lines.
- Python type hints everywhere. No host pip installs.
- Test first; 80% coverage floor. Gates per D-20.
- Conventional commits. New env vars go in `.env.example`. Never print secrets.
- ADR-0015 and PRD govern. `DESIGN.md` is not engaged (no UI in this phase).

## Findings

### 1. Least-privilege session revocation (HIGH)

| Option | Verdict |
|--------|---------|
| **JWT login as the user with `device_id`, then `/logout`** | **Use.** Standard client API, no new secret, no privilege the relay lacks [EXP] |
| Admin API with admin token | Reject. Full server admin; needs a bootstrap step; admins bypass the policy module [EXP] |
| Application service (MSC4190) | Reject. An `as_token` over all users can read, send and invite as anyone [ASSUMED] |
| Module-served revoke route | Fallback only. Needs another secret and private `hs.get_device_handler()` (`ModuleApi` has no delete-device method) [SRC] |

Verified behavior [EXP]:
- `/logout` deletes the device; its access token and refresh token then fail with 401 (`refresh token does not exist`). Other devices are unaffected. Source: `handlers/device.py` `delete_devices` calls `delete_access_tokens_for_devices`.
- **Logging in again with the same `device_id` does not invalidate the earlier tokens.** Old access and refresh tokens keep working. Replacing a session therefore needs logout first, or a new device ID.
- `/logout/all` also works and ends every device.
- `DELETE /v3/devices/{id}` is unusable: it demands interactive auth and offers `flows: []`.

So there is nothing to bootstrap, and `DAYFLOW_MATRIX_ADMIN_TOKEN` should be dropped (D-07 allows this). Send `refresh_token: false` on the revocation login. Treat login+logout success, and only that, as confirmation.

### 2. homeserver.yaml for D-05

Keys below booted and behaved as stated [EXP] unless marked.

| Setting | Value |
|---------|-------|
| `listeners` | one, port 8008, `resources: [{names: [client]}]`, no `federation` [EXP: federation and key paths 404] |
| `federation_domain_whitelist` | `[]` (blocks all; D-05 "no whitelist entries") [SRC] |
| `trusted_key_servers` | `[]` |
| `enable_registration` | `false` [EXP: 403] |
| `password_config` | `{enabled: false, localdb_enabled: false}` [EXP: 400 "Password login has been disabled."] |
| `jwt_config` | `{enabled: true, algorithm: EdDSA, secret: <public key PEM>, issuer: ..., audiences: [...]}` |
| `refreshable_access_token_lifetime` | `15m` [EXP: `expires_in_ms` 899989] |
| `nonrefreshable_access_token_lifetime` | `15m`, so a login without `refresh_token` never yields a permanent token |
| `refresh_token_lifetime` | `30d` (recommendation; unset means refresh tokens never expire) |
| `allow_guest_access` | `false` |
| `user_directory` | `{enabled: false}` [EXP: empty results] |
| `allow_public_rooms_without_auth`, `allow_public_rooms_over_federation` | `false` |
| `room_list_publication_rules`, `alias_creation_rules` | `[{action: deny}]` [ASSUMED syntax; assert in test] |
| `url_preview_enabled` | `false` [EXP: 403] |
| `encryption_enabled_by_default_for_room_type` | `all` [EXP: `m.room.encryption` present] |
| `presence` | `{enabled: false}` |
| `max_upload_size` | `100M` [EXP: 104857600] |
| `report_stats` | `false` |
| `require_auth_for_profile_requests`, `limit_profile_requests_to_users_who_share_rooms` | `true` (recommendation) |
| `enable_3pid_lookup`, `enable_3pid_changes` | `false` |

Omit `registration_shared_secret` and any `admin_contact`/metrics listener.

The relay requests a refresh token with the boolean body field `refresh_token: true` on `/login`; refresh is `POST /_matrix/client/v3/refresh` (`rest/client/login.py`) [EXP]. Also send `device_id`.

`GET /login` advertises exactly `org.matrix.login.jwt` and `m.login.application_service` [EXP]. The second is always appended and is inert with no application service configured. This satisfies D-18: assert that exact set.

`publicRooms` still returns 200 with an empty chunk to authenticated users; assert emptiness and that publishing is refused, not a 403.

### 3. Login rate limits (HIGH)

`rc_login.address` and `.account` default to 0.003/s, burst 5 (`config/ratelimiting.py`). JWT login is limited by client address, and every relay login shares one. With defaults, the sixth login got 429 with `retry_after_ms` about 333 000 [EXP]. That would also stall revocation past 60 s.

```yaml
rc_login:
  address: { per_second: 20, burst_count: 200 }   # one address: the relay
  account: { per_second: 1,  burst_count: 30 }    # session start plus revocations
```
The values are a recommendation [ASSUMED]; public `/login` is blocked at the proxy and the relay rate-limits `POST /v1/messenger/session` per account. Do not forward `X-Forwarded-For` to work around it. The revocation worker must honor `retry_after_ms`.

### 4. Spam-checker semantics (HIGH)

| Question | Answer |
|----------|--------|
| Server admins | Bypass `user_may_invite`, `user_may_join_room`, `user_may_create_room` [EXP create+invite; SRC `handlers/room_member.py:913,1112`, `room.py:1236`]. **Never create an admin user.** |
| Room creator | `user_may_join_room` is not called for the creator's own join (`new_room`) [SRC `room_member.py:1112-1125`]. No creator bypass for invites. |
| `createRoom` with `invite` | `user_may_invite` is called; denial returns 403, **but the room has already been created** (joined rooms went 1 to 2) [EXP] |
| `PUT .../state/m.room.member/{user}` invite | Also goes through `user_may_invite`: 403 [EXP] |
| Exception in callback | Not caught: the request fails with 500, so deny [EXP]. During `createRoom` it can leave a partial room. |
| Timeout | Synapse imposes none. The module must. |
| Bad return value | Denied with a warning [SRC `module_api/callbacks/spamchecker_callbacks.py`] |

Return `NOT_SPAM` or `errors.Codes.FORBIDDEN`. Wrap the whole callback body in `try/except Exception` so failures are a clean 403.

For Phase 2 (note in the module README): `user_may_create_room` receives the request body, so invite lists can be refused before a room exists. No callback covers knocking, to-device messages or key queries [ASSUMED beyond the registered-callback list]; random localparts are the Phase 1 mitigation.

Because Phase 1 denies room creation too, the invite-refusal test needs a room. The integration stack must use a **controllable stub policy service** (allow / deny / deny-invite-only / slow / stopped), separate from the real relay endpoint, which is unit-tested to always deny.

### 5. Module loading and HTTP (HIGH)

Mount `deploy/synapse/dayflow_policy` at `/modules/dayflow_policy:ro`, set `PYTHONPATH=/modules`, and configure `modules: [{module: dayflow_policy.DayFlowPolicy, config: {url, secret_env...}}]` [EXP]. Image Python is 3.13; `jinja2` and `yaml` exist, `pytest` does not, so tests use `unittest` with `docker run --entrypoint python` [EXP].

```python
# Shape verified in the pinned image
from synapse.module_api import ModuleApi, NOT_SPAM, run_in_background, make_deferred_yieldable, errors
from synapse.util.async_helpers import timeout_deferred

d = run_in_background(api.http_client.post_json_get_json, url, body,
                      headers={b"Authorization": [b"Bearer " + secret]})
d = timeout_deferred(deferred=d, timeout=2.0, clock=api._hs.get_clock())  # private attr; pinned version
reply = await make_deferred_yieldable(d)
allow = isinstance(reply, dict) and reply.get("allow") is True
```
- `api.http_client` is the plain client: no IP blocklist, internal hostnames work (`server.py` `get_simple_http_client`) [SRC]. Non-2xx raises; its own timeout is 60 s and does not cover the body.
- A timeout surfaced as `IndexError` (from Twisted's cancellation), after 2.0 s [EXP]. Catch `Exception`, never specific types.
- A response without `Content-Length` over a closing connection raised `PartialDownloadError` and denied [EXP]. Fastify sends the header; the Python stub must too.
- Callback registration: `api.register_spam_checker_callbacks(...)`. Declare `user_may_create_room` with `(user_id, room_config)`.
- The log config needs `disable_existing_loggers: false`, or module log lines vanish [EXP]. Set root level WARNING (INFO request lines carry user IDs, D-13).
- Do not log request bodies; `SimpleHttpClient` logs them at DEBUG.

### 6. Rendering config, secrets, database (HIGH)

`/start.py` in `run` mode does not template from env; `migrate_config` renders a fixed template that cannot express D-05. Use our own entrypoint script (Python, in `deploy/synapse/`):

1. Read env, fail naming the missing variable.
2. `json.dump` a dict to `/data/homeserver.yaml` (JSON is valid YAML, so PEM newlines and quotes need no escaping) [EXP]. Mode 0600, owner 991.
3. `python -m synapse.app.homeserver -c /data/homeserver.yaml --generate-keys` (signing key persists in `/data`).
4. `chown -R 991:991 /data`, then `exec /start.py` with `SYNAPSE_CONFIG_PATH=/data/homeserver.yaml` (it drops to 991). The image has no `/data`, so a named volume starts root-owned [EXP].

Synapse needs: server name, DB password, JWT **public** key only, `macaroon_secret_key`, `form_secret`, policy secret, policy URL. The key script emits all of them; these are Compose-side names beyond the D-07 relay list.

Postgres: separate service with `POSTGRES_INITDB_ARGS: "--encoding=UTF8 --locale=C"` [EXP]. Synapse refuses other collation/ctype (`storage/engines/postgres.py`) and requires PG 14+; use `postgres:17-alpine`. Never set `allow_unsafe_locale`. Initdb args apply only to an empty volume. Image healthcheck (`/health`) works.

### 7. Relay integration points (HIGH) [REPO]

Where sessions must end. D-11 names three; MSG-152 ("device or account") also covers the admin paths.

| Path | Location |
|------|----------|
| User revokes device | `routes/devices.ts:248` |
| Admin revokes device | `admin/routes.ts:587` (SQL `admin_manage_device`) |
| Deletion requested | `routes/account.ts:194` |
| Admin deletion schedule / **purge** | `admin/routes.ts:670` (purge is `DELETE FROM accounts`, cascades) |
| Admin suspend | `admin/routes.ts:489` |
| Admin revoke all sessions | `admin/routes.ts:537` |
| Sign-out | `auth/email.ts:365` to `auth/sessions.ts:565` (`:575` revokes the family) |
| Refresh-token reuse | `auth/sessions.ts:462` |

**Recommended capture:** in `007_messenger.sql`, `SECURITY DEFINER` triggers (pinned `search_path`) on `devices` (becomes revoked), `refresh_sessions` (`revoked_at` NULL to set; rotation sets only `rotated_at`, `db/repository.ts:865`), `accounts` (`suspended_at` or `deletion_scheduled_for` set) delete the matching `matrix_devices` rows; a `BEFORE DELETE` trigger on `matrix_devices` inserts into `matrix_revocations`. One mechanism covers every path, including purge cascades, atomically. With the flag off the tables are empty, so behavior is unchanged.

The memory store has no triggers, so also call one `messenger.endSessions(accountId, deviceId?)` hook from the sites above (idempotent in Postgres) which also kicks the worker. Revocation routes must swallow its errors.

`matrix_revocations` holds `localpart`, `matrix_device_id`, attempts, `next_attempt_at`; **no `account_id`, no foreign key** (it must outlive a purge). The worker has no account context, so claim/complete through `SECURITY DEFINER` functions granted to `dayflow_app`; give the table RLS without `FORCE` and no direct grants. Identities and devices get RLS + FORCE + grants as in `006`. Definer functions bypass forced RLS only because the Compose owner role is a superuser (existing `admin_*` functions rely on the same).

**Ordering rules (tests required):**
- Delete the mapping on revocation, so the next session gets a new random device ID. Otherwise a late retry kills the new session.
- `POST /v1/messenger/session`: insert the mapping, log in, then re-check mapping and device status; if revoked meanwhile, enqueue again and return 401.
- Refuse sessions while `account.deletionScheduledFor` or `suspendedAt` is set; `authenticateRequest` checks only suspension (`auth/sessions.ts:406`).
- If a second session POST for a live device arrives, log out first or accept that old tokens stay valid until device revocation (finding 1).

**Background work today:** `TelemetryHub` (`admin/telemetry.ts`) uses `setInterval(...).unref()`, is enabled by `enableTelemetryTimers` (set in `index.ts`), and stops in an `onClose` hook (`server.ts`). Follow that: `BuildServerOptions` gains `messengerStore`, `matrixFetch`, `enableMessengerWorker`; inject the clock; expose a `drainOnce()` for tests. `index.ts` passes `createPostgresMessengerStore(pool)`.

**Internal policy route:** the global limiter (120/min per IP, `server.ts`) would 429 Synapse; set `config: { rateLimit: false }` or a high route limit. The maintenance-mode hook will 503 it, which correctly denies. Compare the secret with `timingSafeEqual` over hashes.

**Config:** parse in `config.ts` (zod `rawEnvSchema`, all-issues `ConfigError`, `secretValues` list). `parseEd25519PrivateKey` hardcodes `DAYFLOW_JWT_PRIVATE_KEY` in its messages; parameterize the label. Compare keys by exported public key, not by env string.

**RLS tests:** `db/rls.test.ts` uses `TEST_DATABASE_MIGRATE_URL` and `TEST_DATABASE_APP_URL`, skipped otherwise; CI does not set them. The integration script must start an app Postgres (with `postgres-init/01-roles.sh`) in the test project and set both, or the 007 policies and triggers are never exercised. Migration 007 is free in this branch; recheck after rebase.

### 8. Proxy allowlist (MEDIUM)

Default deny. Allow under `/_matrix/client/`:

| Paths | Use |
|-------|-----|
| `versions` | discovery |
| `v3/{sync,capabilities,refresh,logout,account/whoami,joined_rooms,createRoom,delete_devices,notifications}` | session and rooms |
| `v3/{rooms,join,user,profile,keys,room_keys,sendToDevice,devices,pushrules,pushers}/...` | messaging and E2EE |
| `v1/media/{config,download,thumbnail}` | authenticated media (`enable_authenticated_media` defaults true, `config/repository.py:344`) |
| `v1/rooms/...` | relations, threads |

Under `/_matrix/media/`: only `v3/upload` (including `PUT v3/upload/{server}/{id}`) and `v1/create`. Uploads are not under `/client`. Do not allow legacy `media/*/download`.

Excluded on purpose: `login`, `register`, `account/password`, `user_directory`, `publicRooms`, `directory`, `preview_url`, `r0`, `api/v1`, `unstable` (Synapse also serves `/login` under `api/v1`, `r0`, `unstable`), `/_synapse/*` (including `/_synapse/client`, which the Synapse docs proxy by default), `/_matrix/federation`, `/_matrix/key`.

The path list comes from spec knowledge, not from running matrix-js-sdk [ASSUMED]; Phase 3 must confirm it against real SDK traffic, and Phase 6 adds `unstable` MatrixRTC paths.

Apache: `ProxyPass ... nocanon` and `AllowEncodedSlashes NoDecode` are required [DOC reverse_proxy.html]. ModSecurity is incompatible with Synapse; the vhost example needs `SecRuleEngine off` inside `<IfModule security2_module>` [DOC]. Anchor every pattern (`^...(/|$)`). Set `LimitRequestBody` to at least 100 MB.

## Standard Stack

| Component | Version | Note |
|-----------|---------|------|
| `matrixdotorg/synapse` | v1.167.1 @ digest in D-04 | unmodified |
| `postgres` | 17-alpine | Synapse's own, C locale |
| `jose`, `fetch`, `zod`, `pg` | already relay deps | `SignJWT` with `alg: 'EdDSA'`; no new npm dependency |
| Python `unittest` | in image | no pytest |

**Don't hand-roll:** JWT signing (`jose`), refresh-token handling (Synapse), Matrix HTTP client SDK (not needed: three endpoints via `fetch`), YAML templating (dump JSON), job queue library (a table plus a timer matches the codebase).

## Architecture

```
deploy/synapse/            render-config entrypoint, log config
deploy/synapse/dayflow_policy/   __init__.py, tests, LICENSE, README
deploy/apache/matrix.dayflow.my.conf.example
services/relay/src/messenger/    config, matrix-client, store (memory, postgres), session routes, policy route, revocation worker
services/relay/src/db/migrations/007_messenger.sql
services/relay/integration/      *.itest.ts + vitest.integration.config.ts
scripts/                         messenger-keys.mjs, test-messenger-integration.mjs
```

Note for the planner: the root `vitest.config.ts` globs `services/*/vitest.config.ts`, so a differently named config plus `*.itest.ts` stays out of default suites (D-19). Add the directory to a tsconfig so `pnpm typecheck` covers it.

## Common Pitfalls

1. **`${VAR:?}` in a profile service fails every `docker compose` command** on that file, profile off or not [EXP]. Use `${VAR:-}` and validate in the entrypoint. The base file already needs `POSTGRES_PASSWORD`/`POSTGRES_APP_PASSWORD`, so the test harness must supply dummies.
2. **Umask 0007:** new files are 0660, so uid 991 gets `PermissionError` on the module [EXP]. Git does not preserve group/other bits. Copy into an image layer, or have the root entrypoint copy `/modules-src` to a readable path before dropping privileges. Do not rely on `chmod` in the checkout.
3. **Running the wrong Compose project.** Always pass `-p dayflow-messenger-test` and override ports; a bare `docker compose` could address production containers. Port 28008 was free. Tear down with `down -v` on that project only.
4. **Container to host networking:** the stack reaches the relay as `http://relay:8787`, but production's relay is a systemd unit on 127.0.0.1. Make the policy URL configurable; production wiring is Phase 8.
5. **Error text from Synapse or `fetch` into logs.** A `/login` failure body must be reduced to status and errcode; the request body carries the JWT.
6. **Response caching and expiry:** compute `expiresAt` from `expires_in_ms` with the injected clock; set `Cache-Control: no-store`.
7. **Cross-signing reset (Phase 3 flag):** first upload needs no interactive auth (MSC3967), but replacing keys does, and no auth flow exists here [SRC `rest/client/keys.py:525-570`; empty flows seen in EXP for device delete]. A lost-recovery-key reset will need design work.

## Environment Availability

| Dependency | Available | Note |
|------------|-----------|------|
| Docker Compose | yes, v5.0.2 | |
| Synapse image (pinned), postgres:17-alpine | yes, local | no pull needed |
| Node/pnpm toolchain | in use | |
| openssl | yes | key script should use Node `crypto` anyway |
| httpd image for proxy tests | not checked | pull, or test the rules another way |

No Runtime State Inventory: greenfield phase.

## Validation Architecture

### Test framework

| Property | Value |
|----------|-------|
| Framework | Vitest 5.1.2 (project `relay`); Python `unittest` in the Synapse image |
| Quick run | `pnpm test:relay` |
| Full gate | `pnpm lint && pnpm typecheck && pnpm boundaries && pnpm test:relay` |
| Integration | `pnpm test:messenger:integration` (new; opt-in; starts and removes its project; runs the Python tests and RLS tests too) |
| Coverage | `vitest run --project relay --coverage --coverage.include='services/relay/src/messenger/**' --coverage.thresholds.branches=80` [ASSUMED flags; try once] |

### Requirement to check map

| Req | Automated check | Type |
|-----|-----------------|------|
| MSG-151 | Session POST: pending 403, revoked 401, suspended/deleting refused, flag off 404; response holds no JWT | unit |
| MSG-151 | Live: flows are exactly jwt + application_service; password login 400; register 403 | integration |
| MSG-151 | Proxy rules: `/login`, `/register` in v1, r0, v3, unstable, api/v1 and encoded variants, `/_synapse/admin`, `/v1/internal/` return 403/404; allowlisted paths pass | httpd container in test project |
| MSG-152 | Every row of the finding-7 table enqueues (memory); retry, backoff, 429, Synapse down, ordering races | unit |
| MSG-152 | Real Synapse: revoke, then `whoami` and `refresh` 401 within 60 s; same after stop/start of Synapse; triggers including purge; RLS | integration |
| MSG-153 | Localpart lowercase, 128+ bits, no ULID/email/name; device ID random and new after revocation; no display name sent; log canary | unit |
| MSG-154 | Assert the rendered config object; live probes: federation/key 404, directory empty, publicRooms empty, publish refused, preview 403, room encrypted | unit + integration |
| MSG-157 | Module: allow only on `{"allow": true}`; 500, malformed, slow, refused connection all deny | unittest in image |
| MSG-157 | Live: stub allows room creation, then deny-invite / slow / stopped: invite 403 (also via state PUT and createRoom+invite) | integration |
| MSG-157 | Relay policy endpoint: wrong secret 401, right secret `allow:false`, not rate-limited at 120+ | unit |

D-07/D-20: config tests for each missing or malformed variable and equal keys; existing suite unchanged with flag off.

**Sampling:** quick run per task; full gate per commit (D-20); integration per wave and at the phase gate.

**Wave 0 gaps:** integration harness (compose override, stub policy service, runner script); `vitest.integration.config.ts`; Python test directory; messenger env helper in `test-helpers.ts`.

## Security Domain

| ASVS | Applies | Control |
|------|---------|---------|
| V2 Authentication | yes | dedicated Ed25519 key, 60 s JWT, relay-only exchange |
| V3 Session | yes | 15 m access, rotating refresh, device deletion |
| V4 Access control | yes | approved device only, RLS, fail-closed module |
| V5 Input validation | yes | Zod; strict body check on policy route |
| V6 Cryptography | yes | `jose`, Node `crypto`; nothing hand-rolled |

| Threat | STRIDE | Mitigation |
|--------|--------|-----------|
| JWT key theft (any user can be impersonated) | Spoofing | relay-only, redacted, distinct from DayFlow key; Synapse holds only the public key |
| JWT replay (120 s leeway, no single use) | Spoofing | never leaves the relay (D-09) |
| Policy service outage | Elevation | fail closed, 2 s |
| Proxy path bypass | Elevation | default-deny allowlist; no other login flow |
| Identifier or token leakage in logs | Disclosure | canary test; Synapse WARNING level |

## Assumptions Log

| # | Claim | Risk if wrong |
|---|-------|---------------|
| A1 | Proxy allowlist matches matrix-js-sdk traffic | Phase 3 requests blocked; extend the list |
| A2 | `rc_login` and `refresh_token_lifetime` values | tuning only |
| A3 | `room_list_publication_rules`/`alias_creation_rules` syntax | caught by the live probe |
| A4 | Application-service scope (option rejected) | none for the chosen design |
| A5 | No callback covers knock/to-device/key query | Phase 2 scoping |
| A6 | Vitest coverage CLI flags | adjust command |

## Open Questions (RESOLVED: 1 by D-22, 2 by D-27)

1. **Should admin suspend and reuse detection end Matrix sessions?** D-11 lists three events. Recommendation: yes (finding 7); it only narrows access.
2. **Production relay reachability from the Synapse container** (systemd on loopback). Defer to Phase 8; keep the URL configurable.

## Sources

- HIGH: experiments and source from `matrixdotorg/synapse:v1.167.1` (pinned digest); this worktree.
- HIGH: https://element-hq.github.io/synapse/latest/reverse_proxy.html (latest docs, not version-pinned).

**Valid until:** the Synapse pin or relay auth code changes; rebase onto main requires rechecking line numbers.
