---
phase: 01-homeserver-sessions
verified: 2026-12-24T13:32:40Z
status: passed
score: 11/11 must-haves verified (10/11 at first check; gap closed by 01-07)
overrides_applied: 0
gaps:
  - truth: "Every place where a DayFlow session ends also ends the Matrix session (plan 01-05; CONTEXT D-11)"
    status: partial
    reason: "Explicit revocations end the Matrix session. Two cases do not: a sign-out can be undone on a device with a second refresh family, and natural expiry of the DayFlow session ends nothing."
    artifacts:
      - path: "services/relay/src/messenger/postgres-store.ts"
        issue: "lockEligible (line 12) accepts the device if ANY refresh family is live, while sign-out revokes only the presented family (auth/sessions.ts:578). Reproduced on the in-memory store: sign in twice in one browser, sign out (200), POST /v1/messenger/session with the old access token returns 200. Nothing ends that session afterwards. memory-store.ts has the same rule."
      - path: "services/relay/src/db/migrations/007_messenger.sql"
        issue: "Triggers fire only when revoked_at or a status column changes. A refresh session passing expires_at changes no row and no job looks for it, and Synapse sets no session_lifetime, so the Matrix refresh token keeps renewing (from code reading)."
    missing:
      - "Bind eligibility to the caller's refresh family (family ID in the access token), with a two-family test for both stores"
      - "A sweep that removes mappings whose device has no live refresh session, or a recorded decision that expiry does not end messenger sessions"
---

# Phase 1: Homeserver & Sessions Verification Report

**Phase Goal:** An approved DayFlow device can obtain a messenger session on a closed Matrix homeserver, and a revoked device loses it.
**Verified:** 2026-12-24T13:32:40Z
**Status:** gaps_found
**Re-verification:** No, initial verification

The phase goal as written in the roadmap is met: all five success criteria and all five requirements hold, on a real Synapse. The one gap is a plan-level truth that is broader than the roadmap contract (sign-out and expiry, not device or account revocation).

## Goal Achievement

### Observable Truths

| # | Truth | Status | Evidence |
|---|---|---|---|
| 1 | SC1: flag unset leaves the relay as before; partial configuration refuses to boot and names the variable | VERIFIED | `messenger/config.ts:80` returns null without reading anything; `config.ts:475` adds issues to `ConfigError`. Tests: `config.test.ts` (flag ignored; each variable named when missing or malformed), `routes.test.ts` flag-off (status `available:false`, others 404, no timer, no Synapse call). Existing tests changed only by one import line and additions in `logger.test.ts`. |
| 2 | SC2: approved device gets a working session; pending and revoked refused | VERIFIED | `routes.ts:61` `allowPending: false`; `postgres-store.ts:12` checks account, device, refresh session. Live: `session-lifecycle.itest.ts` (whoami and refresh on real Synapse, pending 403). Mutation `allowPending: true` failed 1 test. |
| 3 | SC3: live Synapse refuses registration, password login, federation, directory, public rooms, previews; proxy blocks login and admin | VERIFIED | `entrypoint.py:178-195`. Live: `closed-server.itest.ts`; `proxy.itest.ts` runs the marked blocks of the shipped example files in a real Apache. |
| 4 | SC4: revocation ends the Matrix session within 60 s, including after an outage | VERIFIED | Triggers `007_messenger.sql:178-205`, app hooks, worker. Live: ten paths in `session-lifecycle.itest.ts:130`, outage and relay restart in `revocation-outage.itest.ts`. Dropping two triggers failed the Postgres path tests; removing each app hook failed unit tests. |
| 5 | SC5: relay stopped, direct invitation refused | VERIFIED | `dayflow_policy/__init__.py:84`. Live: `built-relay.itest.ts:157` and `policy.itest.ts`. Unloading the module failed these tests; making it fail open failed 37 Python tests. |
| 6 | Matrix identifiers are random and reveal nothing | VERIFIED | `identifiers.ts` (128 random bits); live test compares against account ID, device ID, email, name. Time-based mutation failed 54 tests. |
| 7 | The signed JWT is never returned to the browser | VERIFIED | `routes.ts` returns a fixed field list; `routes.test.ts` "never the signed token". |
| 8 | No token, JWT or Matrix identifier reaches the log | VERIFIED | Log canaries in `logger.test.ts`, `session-lifecycle`, `revocation-outage`, `built-relay`, `policy.itest.ts`. The example Apache access log is outside these tests (see warnings). |
| 9 | Existing Compose commands work with no messenger variable set | VERIFIED | `docker compose -f deploy/docker/docker-compose.yml --env-file /dev/null config -q` exit 0 (database passwords supplied). |
| 10 | Every place where a DayFlow session ends also ends the Matrix session | PARTIAL (FAILED) | Explicit revocations: yes. Sign-out with a second refresh family, and expiry: no. See gaps. |
| 11 | The checklist and requirement list show only what passed | VERIFIED | Every ticked Phase 1 item has code and a passing test (table below). |

**Score:** 10/11

### Requirements

| Requirement | Status | Code | Test that fails without it |
|---|---|---|---|
| MSG-151 sign-in only through the relay, approved device | SATISFIED | `routes.ts:61`, `matrix-client.ts`, closed `jwt_config`, proxy rules | `closed-server.itest.ts`, `proxy.itest.ts`, `routes.test.ts` refusals. "Public login returns 403/404" holds at the proxy; Synapse itself answers 400 to a password login, and the proxy file is an example, not enabled (H-2, H-3). |
| MSG-152 revocation ends session within 60 s | SATISFIED | triggers, `revocation-worker.ts`, hooks | `session-lifecycle.itest.ts`, `revocation-outage.itest.ts`, `revocation-paths.test.ts`, worker timing tests |
| MSG-153 identifiers reveal nothing | SATISFIED | `identifiers.ts`, migration checks | `config.test.ts`, live comparison test |
| MSG-154 federation, public rooms, directory, previews off | SATISFIED | `entrypoint.py` `render_homeserver` | `deploy/synapse/tests/test_render.py` (enabling previews fails it), `closed-server.itest.ts` |
| MSG-157 policy fails closed | SATISFIED | policy module, `policy-route.ts:51` | `test_policy.py`, `policy.itest.ts`, `built-relay.itest.ts`; relay route mutation to allow failed 7 tests |

No orphaned requirements. MSG-150 (server half) is correctly still Pending.

### Plan checklist (docs/DayFlow-Messenger-Plan.md, Phase 1)

| Ticked item | True? |
|---|---|
| Synapse and Postgres in Compose, profile, digest, loopback | Yes |
| Configuration generated from environment, no committed secret | Yes |
| Federation, registration, passwords, directory, public rooms, previews off | Yes |
| Relay configuration, partial refuses to boot, redaction, no admin secret | Yes |
| `.env.example` and key script | Yes (but see WR-05) |
| Migration with row-level security | Yes (queue table: RLS enabled, not forced, reached only through functions) |
| Session endpoints, approved only, rate limited | Yes (only the start limit is tested; end has WR-03) |
| Device and account revocation ends the session; retries survive an outage | Yes |
| Policy module fails closed | Yes |
| Proxy rules block login, registration, admin | Yes |
| Unit tests plus integration against real Synapse | Yes |
| Messenger-off test | Yes |

The plan says "Tick a box here only when the work is merged"; these are ticked unmerged, with a note saying so. The two rules contradict each other.

### Flag-off path

Unchanged in behaviour. Web and package code has no diff, and `test:bundle` passes. Three differences exist, none observable to a current client: migration 007 always applies; its triggers run on revocations and take a row lock on refresh sessions while doing nothing else; `/v1/messenger/status` now answers `available:false`. An empty `DAYFLOW_MESSENGER_ENABLED=` (set but blank) is rejected at boot, the same as other 0/1 flags.

### Behavioral checks

| Check | Result |
|---|---|
| `pnpm lint`, `typecheck`, `boundaries` | PASS |
| `pnpm test:relay` | 360 passed, 50 skipped (live-database suites) |
| `pnpm test:messenger:integration` | 203 passed, 9 files; 42 Python tests OK; project removed afterwards |
| Branch coverage, new relay files | All at least 85% from unit tests except `postgres-store.ts`, 93.75% from the live run |
| Mutations on a scratchpad copy | 10 unit/Python and 1 live run (34 failures), all caught |
| `pnpm run ci` | FAIL at `unit`: `packages/core` function coverage below 95% in `layout` (94.11%) and `tuning` (88.88%). 2331 tests passed. This branch changes nothing under `packages/`, so it is not caused by Phase 1. |
| `build`, `test:perf`, `test:bundle`, `security:*`, `test:store`, `test:connectors`, `pnpm audit` run separately | PASS |
| `visual`, `a11y` | SKIPPED (browser suites; no web change) |

Production containers `dayflow-postgres-1`, `-redis-1`, `-mailpit-1` were untouched. The main checkout was not written.

### Other findings (warnings, not counted as failed truths)

From `01-REVIEW.md`, checked here by reading the code:

- **WR-03** `DELETE /v1/messenger/session` answers `ok` when the store fails: `service.ts:111` swallows the error and, on this route, no trigger has queued anything. Fix with the gap; it concerns the same promise.
- **WR-04** The example Apache host uses `combined` logging, which would record Matrix IDs next to IP addresses. Fix before the file is enabled.
- **WR-05** Confirmed: the Compose `relay` service reads `.env` and does not override `DAYFLOW_MATRIX_INTERNAL_URL`, whose shipped default `127.0.0.1:8008` is unreachable from inside the container. The test overlay sets `http://synapse:8008`, which hides this. A relay on the host (as in production) is unaffected for sessions.

### Known limits, recorded and accepted as deferred

- Production reachability from Synapse to the systemd relay (D-27, Phase 8). Until then policy checks fail closed.
- The proxy path list is from the specification; Phase 3 checks it against `matrix-js-sdk`.

### Record inconsistencies

`ROADMAP.md` marks Phase 1 complete while `STATE.md` says it is not complete yet. `01-VALIDATION.md` still says `status: draft`, approval pending.

### Human Verification Required

None. One decision is needed for the expiry half of the gap: fix it, or accept it. To accept, add to this frontmatter (it does not cover the sign-out half, which should be fixed):

```yaml
overrides:
  - must_have: "Every place where a DayFlow session ends also ends the Matrix session"
    reason: "{why expiry of a DayFlow session need not end the messenger session}"
    accepted_by: "{name}"
    accepted_at: "{ISO timestamp}"
```

### Gaps Summary

One gap with two causes: the Matrix session is tied to the DayFlow device, not to the DayFlow sign-in. It does not break any roadmap criterion or requirement, because neither sign-out nor expiry is a device or account revocation. It should be closed before Phase 3 gives real clients sessions.

---

_Verified: 2026-12-24T13:32:40Z_
_Verifier: Claude (gsd-verifier)_

---

## Gap closure (2026-12-24, after 01-07)

The original findings above are kept as written. The orchestrator then read the fixes and re-ran the checks; no second independent verifier ran.

| Gap or warning | Closed by | Proof |
|---|---|---|
| Sign-out could be undone from the same device | `cb8eaeb` | Unit, Postgres and route tests that failed on the old code |
| Expired sign-in kept its Matrix session | `380a63a` | Unit and Postgres tests, including a sign-in at the same moment |
| WR-03, WR-04, WR-05, IN-01, IN-02 | `86a6b05`, `8bb685d`, `67f5a20`, `33cf656`, `1b6c54f` | See 01-07-SUMMARY.md |

Re-run: lint, typecheck and boundaries pass; `test:relay` 384 passed, 68 skipped without a database; live suite 228 passed plus 42 Python tests.

Still open, outside this phase: one unexplained 403 on room creation in a single live run (not reproduced); an older DayFlow race in which a sign-out overlapping a token refresh can leave the refreshed DayFlow session alive; `pnpm run ci` fails on `packages/core` coverage, which this branch does not touch.
