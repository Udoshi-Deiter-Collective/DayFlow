---
phase: 01-homeserver-sessions
plan: 02
subsystem: infra
tags: [matrix, synapse, messenger, docker-compose, python, policy, agpl]

requires: []
provides:
  - "deploy/synapse/entrypoint.py: writes and checks Synapse's closed configuration"
  - "dayflow_policy.DayFlowPolicy: asks the relay, and refuses without an explicit yes"
  - "deploy/synapse/contract/policy-requests.json: request shapes for the relay tests"
  - "Compose services synapse and synapse-postgres under the profile messenger"
affects: [01-03, 01-04, 01-05, 01-06]

tech-stack:
  added: ["matrixdotorg/synapse v1.167.1, pinned by digest"]
  patterns:
    - "Python tests run with unittest inside the pinned image, without network or host packages"
    - "Messenger services use ${NAME:-}; the entrypoint names what is missing"

key-files:
  created:
    - deploy/synapse/entrypoint.py
    - deploy/synapse/README.md
    - deploy/synapse/tests/test_render.py
    - deploy/synapse/contract/policy-requests.json
    - deploy/synapse/dayflow_policy/__init__.py
    - deploy/synapse/dayflow_policy/LICENSE
    - deploy/synapse/dayflow_policy/README.md
    - deploy/synapse/dayflow_policy/tests/test_policy.py
  modified:
    - deploy/docker/docker-compose.yml

key-decisions:
  - "The entrypoint checks names, URLs and the policy secret by the same rules as the relay"

# MSG-154 and MSG-157 are advanced here but need the live checks of later plans before they are met.
requirements-completed: []

duration: 7min
completed: 2026-12-24
---

# Phase 1 Plan 02: Closed homeserver Summary

**A Synapse whose closed configuration is confirmed by its own parser, with a policy module that allows contact only on an explicit yes from the relay**

## Performance

- **Started:** 2026-12-24T11:27:48Z
- **Tasks:** 3 of 3
- **Files:** 11 (10 created, 1 modified)

## Accomplishments

- Six kinds of contact action go to the relay. Anything but `{"allow": true}` is a refusal, including errors, cancellation and 2 seconds of silence.
- Synapse does not start with a missing or malformed value. The message names every such variable and shows no value. A private JWT key is refused.
- The existing Compose commands list the same three services as before, with no messenger variable set.

## Task Commits

1. **Task 1: Fail-closed policy module** - `dd04e85`
2. **Task 2: Rendered closed configuration and entrypoint** - `d9ee544`
3. **Task 3: Compose services** - `23d3810`

## Verification

| Check | Result |
|-------|--------|
| Task 1 verify command | Exit 0; 20 tests |
| Task 2 verify command | Exit 0; 21 tests |
| Task 3 verify command | Exit 0 |
| All acceptance criteria | Met |
| `pnpm lint`, `typecheck`, `boundaries` before each commit | Exit 0 |
| `pnpm test:relay` before each commit | 163 passed, 50 skipped (these need a live database), as before the plan |

The Task 2 tests run the real start sequence as root in the image: they write `/data`, generate the signing key, load the configuration with Synapse's parser, and read it and the module as user 991. Only the final hand-over to `/start.py` is replaced.

## Deviations from Plan

**1. [Rule 2 - Missing critical] Stricter value checks than listed**
- The entrypoint also refuses a malformed server name, public URL, policy URL or policy secret. The first two and the secret follow the relay's rules, so both sides refuse the same values.
- **Commit:** `d9ee544`

**2. [Rule 2 - Missing critical] Root does not trust Synapse's directory**
- On a restart, the entrypoint runs as root on `/data`, which belongs to the Synapse user. It therefore replaces files instead of writing through them, changes the owner of links rather than their targets, and generates keys from `/`, so Python does not import from `/data`.
- **Commit:** `d9ee544`

**3. [Rule 2 - Missing critical] The public JWT key also leaves the environment**
- It is not secret, but Synapse does not need it there.
- **Commit:** `d9ee544`

**4. [Process] One commit per task instead of separate RED and GREEN commits**
- D-20 requires passing tests before every commit. Both test files were run and seen to fail first, on a missing import rather than a failed assertion.

## Notes for Later Plans

- The policy secret needs at least 43 base64url characters, in tests too.
- The module logs a malformed reply as `error=MalformedReply`. An explicit `allow: false` is not logged.
- The 2-second limit was tested with a simulated clock. Plan 01-04 tests it against a real server.
- The relay container reads the whole `.env`, so it also receives the `SYNAPSE_*` secrets. This comes from the existing `env_file` entry, which was left alone.
- `docker inspect` shows the secrets of the Synapse container. The README says so.

## Not Proven Here

- The Compose services were never started, as the plan requires. Synapse has not booted with this configuration, connected to its database or served a request.
- No real HTTP call has gone from the module to a relay; the relay endpoint does not exist yet.

## Self-Check: PASSED
