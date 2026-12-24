---
phase: 01-homeserver-sessions
plan: 04
subsystem: testing
tags: [matrix, synapse, messenger, integration, docker-compose, apache, policy, fail-closed]

requires:
  - phase: 01-01
    provides: "Key script, identifiers, throwaway relay database"
  - phase: 01-02
    provides: "Closed Synapse configuration, policy module, request contract"
provides:
  - "pnpm test:messenger:integration: starts, tests and removes a real Synapse stack"
  - "services/relay/integration/support.ts: helpers for further live tests"
  - "deploy/synapse/testing/policy_stub.py: policy service with switchable behavior"
  - "deploy/apache/matrix.dayflow.my.conf.example: default-deny proxy rules"
  - "deploy/apache/relay-internal-block.conf.example: hides /v1/internal"
affects: [01-05, 01-06]

tech-stack:
  added: ["httpd 2.4-alpine, pinned by digest, tests only"]
  patterns:
    - "Live tests are named *.itest.ts and have their own Vitest config, outside the default suites"
    - "Proxy rules are tested from the shipped file, cut out between markers"
    - "Child processes run in their own process group, so an interrupt still cleans up"

key-files:
  created:
    - scripts/test-messenger-integration.mjs
    - services/relay/vitest.integration.config.ts
    - services/relay/tsconfig.integration.json
    - services/relay/integration/support.ts
    - services/relay/integration/closed-server.itest.ts
    - services/relay/integration/policy.itest.ts
    - services/relay/integration/proxy.itest.ts
    - deploy/synapse/testing/policy_stub.py
    - deploy/apache/matrix.dayflow.my.conf.example
    - deploy/apache/relay-internal-block.conf.example
  modified:
    - deploy/docker/docker-compose.messenger-test.yml
    - deploy/synapse/entrypoint.py
    - deploy/synapse/tests/test_render.py
    - package.json
    - tsconfig.json

key-decisions:
  - "Synapse's synapse.handlers.auth logger is limited to ERROR, because its warnings name users"
  - "LimitRequestBody stays in the example but is documented as no safeguard"

# MSG-151 and MSG-157 are advanced here but still need the relay's routes and policy endpoint.
requirements-completed: [MSG-154]

duration: 28min
completed: 2026-12-24
---

# Phase 1 Plan 04: Live test stack Summary

**A real Synapse, started and removed by one command, refuses every open door tried, denies contact in six policy failure modes and with the service stopped, and sits behind Apache rules that withstand disguised paths**

## Performance

- **Started:** 2026-12-24T11:46:00Z
- **Tasks:** 3 of 3
- **Files:** 15 (10 created, 5 modified)

## Accomplishments

- Synapse booted with the configuration of plan 01-02 at the first attempt, and the policy module made its first real HTTP calls.
- A failing policy service always gives a clean 403, never a 500. A slow one is cut off after 2 seconds.
- The proxy tests send raw paths and check who answered, so a refusal by Synapse does not count as one by Apache.

## Task Commits

1. **Task 1: Runner, stub and test project** - `b949706`
2. **Fix found by Task 2: user names in Synapse's log** - `ece241f`
3. **Task 2: Policy fails closed** - `4593fa8`
4. **Task 3: Proxy rules** - `dc2b6b6`

## Verification

| Check | Result |
|-------|--------|
| Task 1 verify command | Exit 0; 75 live tests |
| Task 2 verify command | Exit 0; 91 live tests |
| Task 3 verify command | Exit 0; 181 live tests, none skipped. Repeated once: 181 passed |
| Python tests in the Synapse image | 22 and 20 passed |
| `pnpm test:relay` | 287 passed, 50 skipped, as before the plan; no `.itest.ts` file |
| Live Apache files unchanged since `53d7567` | Yes |
| Other acceptance criteria | Met |
| Containers, volumes, networks and temporary folders left | None |
| Production containers | Running, start times unchanged |

Cleanup was also tested by hand: SIGINT while containers started, SIGTERM and SIGHUP later (each followed by a second signal), a failing test run, and a port in use. Three of those runs had `COMPOSE_PROJECT_NAME` and `COMPOSE_FILE` set to wrong values, which had no effect.

The proxy tests were checked by breaking the rules for one run. Without the dot-segment rule 4 tests fail; without the relay block 10 fail. The files were restored.

The complete example virtual host passes Apache's syntax check with a throwaway certificate.

## Deviations from Plan

**1. [Rule 1 - Bug] Synapse logged the user ID at every first sign-in**
- **Found during:** Task 2. In the failing test, all 30 people of the run appeared in the log.
- **Issue:** Synapse warns "Attempted to login as ... but they do not exist" for each new user. This breaks D-13.
- **Fix:** `render_log_config` limits that one logger to ERROR. A unit test and the live log test cover it.
- **Cost:** other warnings of Synapse's sign-in code are hidden too.
- **Commit:** `ece241f`

**2. [Finding] `LimitRequestBody` has no effect on proxied requests**
- Apache 2.4.72 let larger bodies through, also in an isolated test. The directive stays, as planned, with a comment that says so. Synapse enforces its 100 MB by closing the connection, so a client sees an error such as 502 rather than a clean 413. An upload of exactly 100 MB passes.
- **Commit:** `dc2b6b6`

**3. [Rule 2 - Missing critical] `ProxyAddHeaders Off` in the proxy rules**
- Apache adds X-Forwarded-For itself, so removing the client's header was not enough.
- **Commit:** `dc2b6b6`

**4. [Rule 2 - Missing critical] More shell variables removed than COMPOSE_\***
- Compose prefers the shell over the env file. The runner also drops `DAYFLOW_*`, `SYNAPSE_*`, `POSTGRES_*` and the test variables.
- **Commit:** `b949706`

**5. [Process] No separate RED commits**
- D-20 requires passing tests before every commit. The proxy tests were run against a proxy that refuses everything: 12 failed. Of the policy tests only the log test failed first, because the module already existed.

## Notes for Later Plans

- `pnpm test:messenger:integration integration/policy` runs one file. New `*.itest.ts` files are picked up by themselves.
- The stub denies until a test calls `setPolicy`. Use new people in each case: Synapse limits invitations per person.
- `createRoom` with `visibility: public` succeeds, but Synapse leaves the room out of the public list. Its default preset for such a room lets anyone join who knows the room ID, so the join policy is what protects it. Phase 2 should consider this in its `create_room` rule.
- Synapse never asks the policy about invitations by email or phone, because those are switched off.
- Do not run the suite twice at the same time: the second run removes the first one's containers. After a SIGKILL, the next run cleans up.

## Not Proven Here

- One proxy run took about 90 seconds longer than its tests explain, after an upload that never sent its body. The same sequence, repeated once with timings, and all later runs were normal. The cause is unknown. Every test request now fails after 30 seconds, so a repeat would show.
- The path list has not met a real Matrix client (Phase 3).
- TLS, the host name check, the removal of forwarded headers and the ModSecurity switch were not exercised. The live host may run another Apache version than 2.4.72.
- The policy service was a stub. The relay's own endpoint comes in a later plan.

## Self-Check: PASSED
