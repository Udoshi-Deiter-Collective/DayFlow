---
phase: 01-homeserver-sessions
reviewed: 2026-12-24T13:15:01Z
depth: deep
files_reviewed: 68
files_reviewed_list:
  - .env.example
  - deploy/apache/matrix.dayflow.my.conf.example
  - deploy/apache/relay-internal-block.conf.example
  - deploy/docker/docker-compose.messenger-test.yml
  - deploy/docker/docker-compose.yml
  - deploy/synapse/README.md
  - deploy/synapse/contract/policy-requests.json
  - deploy/synapse/dayflow_policy/README.md
  - deploy/synapse/dayflow_policy/__init__.py
  - deploy/synapse/dayflow_policy/tests/__init__.py
  - deploy/synapse/dayflow_policy/tests/test_policy.py
  - deploy/synapse/entrypoint.py
  - deploy/synapse/testing/policy_stub.py
  - deploy/synapse/tests/__init__.py
  - deploy/synapse/tests/test_render.py
  - package.json
  - scripts/messenger-keys.mjs
  - scripts/test-messenger-integration.mjs
  - services/relay/integration/built-relay.itest.ts
  - services/relay/integration/closed-server.itest.ts
  - services/relay/integration/policy.itest.ts
  - services/relay/integration/proxy.itest.ts
  - services/relay/integration/relay-harness.ts
  - services/relay/integration/revocation-outage.itest.ts
  - services/relay/integration/session-lifecycle.itest.ts
  - services/relay/integration/support.ts
  - services/relay/src/admin/auth.ts
  - services/relay/src/admin/oauth-store.ts
  - services/relay/src/admin/routes.ts
  - services/relay/src/auth/sessions.ts
  - services/relay/src/config.test.ts
  - services/relay/src/config.ts
  - services/relay/src/db/migrations/007_messenger.sql
  - services/relay/src/index.ts
  - services/relay/src/logger.test.ts
  - services/relay/src/logger.ts
  - services/relay/src/messenger/config.test.ts
  - services/relay/src/messenger/config.ts
  - services/relay/src/messenger/fake-matrix.ts
  - services/relay/src/messenger/http.ts
  - services/relay/src/messenger/identifiers.ts
  - services/relay/src/messenger/matrix-client.test.ts
  - services/relay/src/messenger/matrix-client.ts
  - services/relay/src/messenger/memory-store.test.ts
  - services/relay/src/messenger/memory-store.ts
  - services/relay/src/messenger/migration.test.ts
  - services/relay/src/messenger/policy-route.test.ts
  - services/relay/src/messenger/policy-route.ts
  - services/relay/src/messenger/postgres-store.pg.test.ts
  - services/relay/src/messenger/postgres-store.ts
  - services/relay/src/messenger/revocation-paths.test.ts
  - services/relay/src/messenger/revocation-worker.test.ts
  - services/relay/src/messenger/revocation-worker.ts
  - services/relay/src/messenger/routes.test.ts
  - services/relay/src/messenger/routes.ts
  - services/relay/src/messenger/service.test.ts
  - services/relay/src/messenger/service.ts
  - services/relay/src/messenger/store.ts
  - services/relay/src/messenger/test-harness.ts
  - services/relay/src/routes/account.ts
  - services/relay/src/routes/devices.ts
  - services/relay/src/server.ts
  - services/relay/src/test-helpers.ts
  - services/relay/tsconfig.integration.json
  - services/relay/tsconfig.json
  - services/relay/tsconfig.test.json
  - services/relay/vitest.integration.config.ts
  - tsconfig.json
findings:
  critical: 0
  warning: 5
  info: 3
  total: 8
status: issues_found
---

# Phase 1: Code Review Report

**Reviewed:** 2026-12-24T13:15:01Z
**Depth:** deep
**Files Reviewed:** 68
**Status:** issues_found

## Summary

No critical defect found. Five warnings. WR-01 to WR-03 are gaps in the two session properties: only a live device gets a session, and every ended DayFlow session ends the Matrix session. Fix those before Phase 3 gives real clients a session.

**How this was checked.** By reading the code. WR-01 and WR-03 were also reproduced against the in-memory relay, with a throwaway test outside the repository. No container, database or integration suite was run, so statements about Postgres locking and Synapse come from the code and general knowledge of both, not from a run in this review. Spotify code was skipped, including its lines in the shared files.

**Examined without a finding:**

- *Login against revocation and re-login.* The recheck after login, the version on queue rows and the lock order cover the interleavings traced: revocation before, during and after the login, a lost login answer, two logins at once, and resume.
- *Lock order in 007.* Account, device, refresh sessions, mapping. It is consistent with `revokeDevice`, sign-out, suspension, revoke-all, purge and refresh rotation. No new deadlock found.
- *SECURITY DEFINER and RLS.* Search paths are pinned, PUBLIC is revoked, and the relay role cannot touch the queue table. The functions depend on the owner bypassing RLS, as those in 001 and 004 already do.
- *Policy.* The module and the endpoint deny on every failure path traced.
- *Matrix proxy allowlist.* No bypass to login, registration or admin paths found.
- *Entrypoint.* Secrets are written with mode 0600, removed from the environment and never printed.
- *Worker.* Attempts are bounded in time, and no unhandled rejection was found.

## Warnings

### WR-01: A signed-out device can open a new Matrix session if it has a second refresh family

**File:** `services/relay/src/messenger/postgres-store.ts:32-38` (also `memory-store.ts:47-55`, `services/relay/src/auth/sessions.ts:343-360` and `:578`)

**Issue:** `lockEligible` accepts the device if *any* of its refresh sessions is live. Sign-out revokes only the family of the presented cookie. One device can have several live families: `enrollDeviceForLogin` reuses a remembered device, and `issueSessionForDevice` adds a family without revoking the earlier one.

**Failure scenario:**

1. A person signs in, then signs in again in the same browser without signing out. The device now has families F1 and F2, and the cookie holds F2.
2. They sign out. F2 is revoked and the Matrix session ends.
3. The DayFlow access token is valid for up to 15 more minutes. A second tab, or anyone holding that token, calls `POST /v1/messenger/session`.
4. F1 is still live, so the relay returns a new Matrix session. The sign-out is already over, so nothing ends this session.

Reproduced: sign-out returned 200, and the session request after it returned 200 with tokens. This is the case `store.ts` says the refresh check prevents.

From reading, a sign-out that overlaps a refresh rotation has the same effect. The family update cannot see the row the rotation has not committed yet, so that row stays live. That race is older than this phase, but the new check relies on its result.

**Fix:** Bind the check to the session, not the device. Add the family ID as a claim in the DayFlow access token, pass it to `openDevice`, and require that family to be live:

```sql
SELECT 1 FROM refresh_sessions
WHERE account_id = $1 AND device_id = $2 AND family_id = $3
  AND revoked_at IS NULL AND expires_at > NOW()
FOR SHARE
```

Refuse a token without the claim; clients get a new one within 15 minutes. Keep locking all live rows of the device, so that revoking any of them still waits. For the rotation race, make sign-out and rotation take a common lock, for example on the device row. Add tests with two families on one device, for both stores.

### WR-02: Nothing ends the Matrix session when the DayFlow session expires

**File:** `services/relay/src/db/migrations/007_messenger.sql:190-195`, `deploy/synapse/entrypoint.py:192-195`

**Issue:** The triggers fire when `revoked_at` or a status changes. A refresh session that passes `expires_at` changes no row, and no job looks for it. In Synapse, `refresh_token_lifetime: 30d` applies to each refresh token, and every refresh issues a new one. `session_lifetime`, which would cap the whole session, is not set. The proxy allows `/refresh`.

**Failure scenario:** A browser loses its DayFlow cookie, or the person stops using DayFlow. After 30 days the DayFlow session has expired. Whoever holds the Matrix refresh token, such as a leftover client or a thief, keeps refreshing it at least once a month and stays signed in indefinitely. D-22 does not list expiry, so this looks like a gap in the design and not a coding slip.

**Fix:** Let the worker remove mappings whose device has no live refresh session, every minute or so. The mapping trigger then queues the logout. It needs a `SECURITY DEFINER` function in a new migration, because the relay role sees one account at a time:

```sql
DELETE FROM matrix_devices m
WHERE NOT EXISTS (
  SELECT 1 FROM refresh_sessions r
  WHERE r.device_id = m.device_id AND r.revoked_at IS NULL AND r.expires_at > NOW()
);
```

Check its lock order against `openDevice`. A `session_lifetime` in Synapse is a useful second limit, but does not follow the DayFlow session. If the gap is accepted instead, record that decision.

### WR-03: `DELETE /v1/messenger/session` answers `ok` when nothing was ended or queued

**File:** `services/relay/src/messenger/service.ts:111-123`, `services/relay/src/messenger/routes.ts:103-108`

**Issue:** `endSessions` swallows every store error. Its comment says the Postgres triggers have already queued the work. That holds for the revocation routes, where an earlier statement fired a trigger. It does not hold here: this route's only database write is the `DELETE` that just failed.

**Failure scenario:** The pool times out or the connection drops during the request. The client gets `200 {"ok":true}` and discards its tokens. The mapping remains, no row is queued, and the Matrix session stays usable with no retry. Reproduced with a store whose `endSessions` throws: the answer was 200, and the same Matrix device could still be resumed.

**Fix:** Keep the version that never rejects for the hooks, and give the route one that does:

```ts
// service
endOwnSession: async (accountId, deviceId) => {
  await store.endSessions(accountId, deviceId); // may reject: nothing else has queued this
  worker.kick();
},
```

The route's existing error handler then answers 500 without details, and the client can retry. Add a route test with a failing store.

### WR-04: The example Apache host logs Matrix IDs with IP addresses

**File:** `deploy/apache/matrix.dayflow.my.conf.example:86-87`

**Issue:** `CustomLog ... combined` records the full request line. Many allowed paths carry identifiers, for example `/_matrix/client/v3/user/@u.../filter`, `/profile/@u...`, `/devices/<id>` and `/rooms/!.../`. The log would hold Matrix user, device and room IDs beside client IP addresses and times. It would also record a token sent as `?access_token=`. The relay and Synapse are both configured to avoid exactly this. The error log adds the path of each refused request.

The file is not enabled yet. The integration test does not catch this, because it runs only the marked block, which excludes the log lines.

**Fix:** Log no path, query or referrer:

```apache
LogFormat "%h %t %m %>s %b %D" dayflow_matrix
CustomLog ${APACHE_LOG_DIR}/dayflow-matrix-access.log dayflow_matrix
LogLevel crit
```

Decide whether `%h` is needed at all. Move the lines into the tested block and assert that no identifier appears in the output.

### WR-05: With the shipped defaults, the Compose relay cannot reach Synapse

**File:** `deploy/docker/docker-compose.yml:43-51`, `.env.example:189`, `scripts/messenger-keys.mjs:24`

**Issue:** The `relay` service reads `.env`, where both the example and the key script set `DAYFLOW_MATRIX_INTERNAL_URL=http://127.0.0.1:8008`. Inside the relay container that address is the container itself. Compose does not override it, although it does override the database and Redis addresses for the same reason. Meanwhile `SYNAPSE_POLICY_URL` defaults to `http://relay:8787/...`, which works only with the Compose relay.

**Failure scenario:** Someone follows the README, sets the flag and starts the profile. The relay starts normally, every session request returns 503, and no queued revocation is ever delivered. The test overlay sets `http://synapse:8008` itself (`docker-compose.messenger-test.yml:37`), so the built-relay test passes although the shipped file does not work.

A relay on the host has the opposite problem with the policy URL. That is recorded as D-27 and fails closed.

**Fix:** Set the address in the `relay` service and remove it from the test overlay, so the test covers the shipped file. The overlay replaces nothing else in that block, because Compose merges `environment`:

```yaml
      DAYFLOW_MATRIX_INTERNAL_URL: http://synapse:8008
```

Say in `.env.example` that the value there is for a relay on the host.

## Info

### IN-01: Migration 007 has no lock timeout

**File:** `services/relay/src/db/migrations/007_messenger.sql:16-22, 183-202`

**Issue:** The foreign keys and `CREATE TRIGGER` take locks on `accounts`, `devices` and `refresh_sessions` that block writes until the migration commits. The work itself is short and rewrites no table. But if a long transaction holds one of these tables, the migration waits, and sign-ins and refreshes queue behind it with no limit.

**Fix:** Before the first production run, set a timeout for the migration, for example `PGOPTIONS='-c lock_timeout=5s'` on the migrate command, and retry if it fails. Alternatively add `SET LOCAL lock_timeout = '5s';` to the file, but only if it has not been applied anywhere that matters, because the migrator checks its checksum.

### IN-02: Synapse shares a network with the relay's Postgres and Redis

**File:** `deploy/docker/docker-compose.yml:109-111`

**Issue:** Synapse joins `internal` to reach the relay's policy endpoint. That also gives it a route to the relay's Postgres and to Redis, which has no password and holds sign-in challenges. Synapse is the component that handles input from users' Matrix clients, so a compromise there would reach further than needed.

**Fix:** Add the `relay` service to the `messenger` network and take `synapse` off `internal`. The names `relay` and `synapse` still resolve. Check that commands without the profile are unaffected.

### IN-03: Test gaps that hide the warnings above

**File:** `services/relay/src/messenger/routes.test.ts`, `services/relay/src/messenger/revocation-paths.test.ts`, `services/relay/src/messenger/postgres-store.pg.test.ts:219-229`

**Issue:** The tests are otherwise strong: they check real token death, exact sets of ended devices and forced race orders. These cases are missing:

- Sign-out is only tested on a device with one refresh family (WR-01).
- Expiry is tested as a reason to refuse a new session, but not as something that ends an existing one (WR-02).
- The failing-queue test covers the revocation routes, not `DELETE /v1/messenger/session` (WR-03).

**Fix:** Add these with the fixes.

---

_Reviewed: 2026-12-24T13:15:01Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: deep_
