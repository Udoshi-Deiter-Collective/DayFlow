# Phase 1: Homeserver & Sessions - Context

**Gathered:** 2026-12-24
**Status:** Ready for planning
**Source:** ADR-0015, PRD Amendment A2, docs/DayFlow-Messenger-Plan.md

<domain>
## Phase Boundary

Server side only. An approved DayFlow device can obtain a Matrix session on a closed Synapse; a revoked one loses it; contact policy fails closed. No web client, no contacts, no messages UI, no calls. No production deployment.
</domain>

<decisions>
## Implementation Decisions

### Environment and safety
- **D-01:** Work only in `/home/smudoshi/Github/UDC/DayFlow-messenger` on `feature/messenger`. Never edit, build in, or switch branches in `/home/smudoshi/Github/UDC/DayFlow`: production runs from it.
- **D-02:** Never touch running containers `dayflow-postgres-1`, `dayflow-redis-1`, `dayflow-mailpit-1`, their volumes, or ports 8787, 4180, 15432, 16379, 11025, 18025. Integration tests use a separate Compose project name (`dayflow-messenger-test`), other loopback ports, and throwaway volumes. Tear down only that project.
- **D-03:** No push, no deploy, no Apache or systemd change on the host. Proxy rules are written as repository files only.

### Homeserver
- **D-04:** `matrixdotorg/synapse:v1.167.1@sha256:7349ce7195d8154b9aa1ba683cbae695d94b8eae172819bd3b372b94f2eb0550`, unmodified, in `deploy/docker/docker-compose.yml` under the profile `messenger`, bound to loopback. Its own Postgres container and volume (Synapse needs C collation), never the relay's database.
- **D-05:** Closed configuration: no federation listener or whitelist entries, no registration, no password login, no guest access, no public rooms, no user directory search, no link previews, encryption on by default for all rooms, presence off, 100 MB uploads, refreshable access tokens of 15 minutes. No telemetry (`report_stats: false`).
- **D-06:** Configuration is rendered from environment values at container start or by a script. No secret is committed. Server name defaults to `localhost` for development; the production name is a human decision (H-2) and must be set explicitly.

### Relay
- **D-07:** Settings, all optional unless the flag is on: `DAYFLOW_MESSENGER_ENABLED` (0/1, default 0), `DAYFLOW_MATRIX_SERVER_NAME`, `DAYFLOW_MATRIX_PUBLIC_URL`, `DAYFLOW_MATRIX_INTERNAL_URL`, `DAYFLOW_MATRIX_JWT_PRIVATE_KEY` (Ed25519, dedicated), `DAYFLOW_MATRIX_ADMIN_TOKEN` or an equivalent least-privilege mechanism chosen in research, `DAYFLOW_MATRIX_POLICY_SECRET`. Flag on with any missing or malformed value: refuse to boot and name the variable. All secrets join `secretValuesForRedaction`. The messenger key must differ from `DAYFLOW_JWT_PRIVATE_KEY`; refuse to boot if equal.
- **D-08:** Endpoints: `GET /v1/messenger/status`, `POST /v1/messenger/session`, `DELETE /v1/messenger/session`. Use the existing `authenticateRequest` with `allowPending: false`, Zod, the existing error envelope and rate limiter. Flag off: status reports `available: false`; the others return 404.
- **D-09:** The relay signs a 60-second EdDSA JWT (`iss`, `aud`, `sub`, `iat`, `nbf`, `exp`) and exchanges it with Synapse `/login` (`org.matrix.login.jwt`) itself. The JWT is never returned to the browser. The response carries homeserver URL, user ID, device ID, access token, refresh token, expiry. `Cache-Control: no-store`.
- **D-10:** Localpart and Matrix device ID are random (at least 128 bits for the localpart, lowercase, no ULIDs, no email, no display name). Mapped in migration `007_messenger.sql` with RLS, policies and `dayflow_app` grants in the style of 006. Display name is not sent to Synapse in this phase.
- **D-11:** Revoking a device, starting account deletion, and signing out end the Matrix session. The revocation is written to a pending table in the same step, attempted at once, and retried with backoff by a worker until Synapse confirms. Revocation of the DayFlow device never fails because Synapse is down. Target: 60 seconds once Synapse is reachable.
- **D-12:** Dependency injection like the other routes (`options.<x>Fetch`), a memory store for unit tests and a Postgres store for production. No new runtime dependency unless research shows it is unavoidable; `jose` and `fetch` cover this.
- **D-13:** No token, JWT, localpart-to-account mapping or invite data in logs. Extend the redaction canary test.

### Policy module
- **D-14:** Python module in `deploy/synapse/dayflow_policy/`, AGPL-3.0 with its own LICENSE and a README explaining why. Implements `user_may_invite`, `user_may_create_room`, `user_may_join_room`, `user_may_create_room_alias`, `user_may_publish_room`, `user_may_send_3pid_invite`.
- **D-15:** It calls `POST /v1/internal/messenger/policy` on the relay with a shared secret (constant-time check) and a 2-second timeout. Only an explicit `{"allow": true}` allows. Timeout, non-200, malformed body: deny. The relay endpoint denies everything in Phase 1 and is refused at the public proxy.
- **D-16:** Python type hints and tests runnable inside the pinned Synapse image, so no host Python packages are needed.

### Proxy
- **D-17:** `deploy/apache/matrix.dayflow.my.conf.example` allows only the `/_matrix/client/` and `/_matrix/media/` paths a client needs, and blocks `/login`, `/register`, `/_synapse/admin`, federation and key-server paths in every API version. `/v1/internal/` is blocked for the relay host in an example snippet; do not edit the live vhost files.
- **D-18:** Because the proxy is not in the test stack, public login must also be useless on its own: no login flow other than JWT is offered by Synapse, and the JWT key exists only in the relay.

### Testing
- **D-19:** Test first. Unit tests join `pnpm test:relay`. The real-Synapse suite is opt-in: `pnpm test:messenger:integration` starts and removes its own Compose project; it must not run in, or slow, the default suites. At least 80% branch coverage on new relay files.
- **D-20:** Existing tests pass unchanged with the flag off. Gates before each commit: `pnpm lint`, `pnpm typecheck`, `pnpm boundaries`, `pnpm test:relay`.

### Added after research (these win over anything above)
- **D-21:** No `DAYFLOW_MATRIX_ADMIN_TOKEN` and no Synapse admin user, ever: admins bypass the policy module. The relay ends a session by logging in as that user with the target device ID (`refresh_token: false`) and calling `/logout`.
- **D-22:** Database triggers capture revocation, as in research finding 7. They cover user and admin device revocation, sign-out, revoke-all, refresh-token reuse, suspension, scheduled deletion and purge. `matrix_revocations` has no foreign key and no account ID.
- **D-23:** `POST /v1/messenger/session` has two modes. With no body it creates a **new** random Matrix device and queues the device's previous one for revocation, because a browser that lost its tokens has also lost its encryption keys. With `{"resumeDeviceId": "<id>"}` matching the current mapping, it signs in again as that same Matrix device; a mismatch returns 409 and changes nothing.
- **D-24:** `rc_login` is raised as in research finding 3. The worker honours `retry_after_ms`.
- **D-25:** No `${VAR:?}` in messenger Compose services; the entrypoint validates and names missing variables. `docker compose config` on the existing file must succeed with no messenger variables set.
- **D-26:** The root entrypoint copies the policy module to a readable path before dropping privileges, so host umask cannot break it.
- **D-27:** Production reachability between the Synapse container and the systemd relay is deferred to Phase 8; the policy URL is configurable. Record it in STATE.md.

### Added after review and verification
- **D-28:** The DayFlow access token carries the ID of its refresh family. A Matrix session needs that family to be live, not just any sign-in on the device. A token without the claim is refused for messaging only, and the client refreshes. Nothing else changes for DayFlow sign-in.
- **D-29:** When a device's last DayFlow sign-in expires, its Matrix session ends too. The worker finds mappings without a live refresh session and queues them like any revocation.
- **D-30:** `DELETE /v1/messenger/session` reports failure when nothing was ended or queued. The other revocation routes still never fail because of the messenger.

### Claude's Discretion
File split inside `services/relay/src/messenger/`, retry timings, script names, exact error codes.
</decisions>

<canonical_refs>
## Canonical References

- `docs/adr/README.md` (ADR-0015, also 0005, 0008, 0010) — architecture and rejected options
- `docs/DayFlow-PRD.md` §15.5, §17.1 (T-13 to T-19), §18.6, Appendix A.7
- `docs/DayFlow-Messenger-Plan.md` — phase checklist
- `docs/AUTH-AND-USER-MANAGEMENT-SPEC.md` — accounts, devices, RLS
- `services/relay/src/config.ts`, `server.ts`, `auth/sessions.ts`, `routes/devices.ts`, `routes/account.ts`, `db/repository.ts`, `db/rls.test.ts`, `db/sync-store.ts`, `db/migrations/006_content_sync.sql` — patterns to follow
- `deploy/docker/docker-compose.yml`, `.env.example`
- https://element-hq.github.io/synapse/latest/ — `jwt.md`, `modules/spam_checker_callbacks.md`, configuration manual
</canonical_refs>

<specifics>
## Verified Facts

- The pinned Synapse image has authlib 1.9.1, and `JsonWebToken(["EdDSA"])` verifies a token against an Ed25519 public key in PEM (tested 2026-12-24).
- Synapse validates tokens with 120 s leeway and does not enforce single use, hence D-09.
- Baseline before work: 22 relay test files, 99 passed, 9 skipped.
- Another session is changing `config.ts`, `server.ts` and `.env.example` on main (Spotify). Keep edits to those files small and grouped.
</specifics>

<deferred>
## Deferred Ideas

Contacts, age band, blocks, reports (Phase 2); any web code (Phase 3); LiveKit (Phase 6); Matrix Authentication Service; production host rollout (Phase 8).
</deferred>
