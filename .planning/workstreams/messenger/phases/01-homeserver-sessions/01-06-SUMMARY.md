---
phase: 01-homeserver-sessions
plan: 06
subsystem: testing
tags: [matrix, synapse, messenger, integration, revocation, postgres, docker-compose, policy]

requires:
  - phase: 01-04
    provides: "Runner, throwaway stack and support.ts"
  - phase: 01-05
    provides: "Relay endpoints, revocation hooks and the policy endpoint"
provides:
  - "createLiveRelay: the relay in process, on real Postgres and a real Synapse"
  - "Live proof of ten revocation paths, a Synapse outage and a relay restart"
  - "The shipped relay image in the test project, asked by the real policy module"
affects: [02-contacts-safety-policy, 03-encrypted-client-core, 08-launch-readiness]

tech-stack:
  added: []
  patterns:
    - "eventually() has the 60 seconds of MSG-152 as its default limit and returns the measured time"
    - "The outage test starts Synapse when the pause between attempts is at its longest"

key-files:
  created:
    - services/relay/integration/relay-harness.ts
    - services/relay/integration/session-lifecycle.itest.ts
    - services/relay/integration/revocation-outage.itest.ts
    - services/relay/integration/built-relay.itest.ts
  modified:
    - services/relay/integration/support.ts
    - scripts/test-messenger-integration.mjs
    - deploy/docker/docker-compose.messenger-test.yml
    - docs/DayFlow-Messenger-Plan.md
    - .planning/workstreams/messenger/STATE.md
    - .planning/workstreams/messenger/REQUIREMENTS.md
    - .planning/workstreams/messenger/phases/01-homeserver-sessions/01-VALIDATION.md

key-decisions:
  - "The built relay is tested as its Docker image, so the policy module can reach it without opening a port of the host to containers"

requirements-completed: [MSG-151, MSG-152, MSG-153, MSG-154, MSG-157]

completed: 2026-12-24
---

# Phase 1 Plan 06: End-to-end proof Summary

**On a real Synapse, both tokens stop working about 0.3 seconds after a DayFlow revocation, about 2 seconds after a purge that bypasses the relay's routes, and 32 seconds after Synapse returns from an outage**

No defect in earlier code was found, and no file under `services/relay/src` changed.

## Task Commits

1. **Task 1: Session lifecycle and revocation** - `51f4be5`
2. **Task 2: Synapse outage and relay restart** - `c4ed35f`
3. **Addition: the built relay** - `4e73ba5`
4. **Task 3: Records** - `ec09590`

## Measured revocation times

Limit: 60 seconds. The values come from the first full run after the last test change. The checks run every 250 ms, so a value near 265 means "ended before the second check".

| Path | Milliseconds until both tokens gave 401 |
|------|------|
| Device revoke by the user | 265 |
| Sign-out | 264 |
| Account deletion request | 266 |
| Admin device revoke | 264 |
| Admin suspend | 266 |
| Admin revoke-sessions | 264 |
| Admin purge | 269 |
| Purge in the database, without the route | 2044 (up to about 5 seconds, depending on the timer) |
| Admin deletion schedule (addition) | 275 |
| Refresh-token reuse (addition) | 272 |

| After an outage, from the first healthy answer | Milliseconds |
|------|------|
| Device revoke / sign-out / admin purge, after six failed attempts | 31848 / 31847 / 31848 |
| Sign-out, with the relay restarted during a 20-second outage | 1785 |

The first outage ends just after the sixth failed attempt, when the next one is 30 seconds away. That is close to the worst case, which plan 01-03 calculated as 55 seconds.

## Verification

| Check | Result |
|-------|--------|
| Commit gate (`lint`, `typecheck`, `boundaries`, `test:relay`) | Exit 0; 351 passed, 50 skipped (these need a database) |
| `pnpm test:messenger:integration` | Exit 0; 203 live tests in 9 files, none skipped; 22 and 20 Python tests |
| The same, with coverage of `postgres-store.ts` | Exit 0; branches 93.75% (15/16) |
| Unit coverage command of plan 01-05 | Exit 0; branches 94.33% (250/265) |
| Containers and volumes left | None |

The live run includes the 50 tests that `test:relay` skips.

One test was checked by breaking the code: with the worker's timer off, the purge without the route fails after 60 seconds. The change was reverted.

### Existing tests unchanged (D-20): one line differs

The plan expects 0 deleted lines. `logger.test.ts` shows 106 added and 1 deleted. The deleted line is an import:

```diff
-import { describe, expect, it } from 'vitest';
+import { describe, expect, it, vi } from 'vitest';
```

No assertion or existing test was lost or changed. The other listed files are new files in `src/messenger/`. `server.test.ts` and `config.test.ts` are not listed.

### What shows each ticked checklist item

| Item | Shown by |
|------|----------|
| Synapse and Postgres in Compose | `docker compose config` on the shipped file: profile, digest, `127.0.0.1`; every live run boots it |
| Generated configuration, no secret committed | `test_render.py`; a search of the branch diff for private keys found none |
| Federation, registration and the rest off | `closed-server.itest.ts` |
| Relay configuration | `messenger/config.test.ts`; log canary in `logger.test.ts` |
| `.env.example` and key script | `config.test.ts` (script); each live run uses the script; all six messenger variables are in `.env.example` |
| Migration with RLS | `migration.test.ts`, `postgres-store.pg.test.ts` |
| Session endpoints | `routes.test.ts`, including the 429 test; `session-lifecycle.itest.ts` |
| Revocation, also after an outage | `session-lifecycle.itest.ts`, `revocation-outage.itest.ts` |
| Policy fails closed | `test_policy.py`, `policy.itest.ts`, `built-relay.itest.ts` |
| Proxy rules | `proxy.itest.ts` |
| Unit and integration tests | The two suites above |
| Messenger off | `routes.test.ts` with the flag off; `revocation-paths.test.ts` compares answers; the older tests pass |

The item on relay configuration mentioned an admin secret. It now says that none exists (D-21).

## Deviations from Plan

**1. [Addition] The built relay and the real policy endpoint**
- Asked for with this task. The runner builds the relay image. `built-relay.itest.ts` starts it with Postgres, Redis and Synapse.
- It works off a revocation that was waiting before it started, opens a session, ends it on device revocation, and stops on SIGTERM with exit code 0 and no logged error.
- Synapse is then pointed at the relay. An invitation, a new room and a join each get 403. The relay's log shows three answers with status 200, and the policy module reports no failure, so these are the relay's own refusals. With the relay stopped, an invitation is still refused.
- **Cost:** the first run needs the network and took almost 3 minutes for the image. A full run now takes about 4 minutes.
- **Commit:** `4e73ba5`

**2. [Addition] Two more revocation paths and a longer outage**
- Admin deletion schedule and refresh-token reuse were added. The outage test waits for the longest pause instead of a fixed 20 seconds, which first gave a flattering 1.5 seconds.

**3. [Process] No separate RED commits**
- The tests passed at once, because the code existed already. The broken-timer check above shows that one of them can fail.

## Notes for Later Plans

- After Synapse is stopped or recreated, call `restartProxy()`: Apache looks up its address only once.
- The runner now also needs port 28787. It removes the relay image afterwards; Docker keeps the build cache and the `node:24-alpine` base.
- `STATE.md` shows 0 of 8 phases, because the phase awaits review. The GSD progress command would show 100%, since it counts only the plans written so far.

## Not Proven Here

- Production runs the relay from systemd on the host, not from the image. That start was not exercised, and Synapse cannot reach that relay yet (D-27, Phase 8).
- The built relay was not signed in to by email. Its test signs a DayFlow token with the relay's key.
- Migration 007 has not run on a database with existing data.
- The times hold for a handful of waiting revocations and one relay. Thousands were not tried.
- TLS, a real browser and a real Matrix client were not involved.

## Self-Check: PASSED
