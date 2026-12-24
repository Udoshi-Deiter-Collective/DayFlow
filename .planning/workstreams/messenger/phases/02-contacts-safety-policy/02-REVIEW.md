---
phase: 02-contacts-safety-policy
reviewed: 2026-12-24T20:32:22Z
depth: standard
commit: d414bbfb14fa3c604bb80845e7f09345fc095033
files_reviewed: 46
files_reviewed_list:
  - services/relay/src/db/migrations/007_messenger.sql
  - services/relay/src/db/migrations/008_messenger_contacts.sql
  - services/relay/src/db/migrations/009_messenger_reports.sql
  - services/relay/src/messenger/admin-routes.ts
  - services/relay/src/messenger/config.ts
  - services/relay/src/messenger/contact-routes.ts
  - services/relay/src/messenger/http.ts
  - services/relay/src/messenger/identifiers.ts
  - services/relay/src/messenger/invite-tokens.ts
  - services/relay/src/messenger/matrix-client.ts
  - services/relay/src/messenger/pair-rules.ts
  - services/relay/src/messenger/policy-route.ts
  - services/relay/src/messenger/policy.ts
  - services/relay/src/messenger/postgres-safety-store.ts
  - services/relay/src/messenger/postgres-store.ts
  - services/relay/src/messenger/queue-loop.ts
  - services/relay/src/messenger/report-purge.ts
  - services/relay/src/messenger/report-routes.ts
  - services/relay/src/messenger/report-store.ts
  - services/relay/src/messenger/reports.ts
  - services/relay/src/messenger/revocation-worker.ts
  - services/relay/src/messenger/room-cleanup.ts
  - services/relay/src/messenger/room-worker.ts
  - services/relay/src/messenger/routes.ts
  - services/relay/src/messenger/service.ts
  - services/relay/src/server.ts
  - services/relay/src/index.ts
  - services/relay/src/config.ts
  - services/relay/src/logger.ts
  - services/relay/src/crypto/tokens.ts
  - services/relay/src/auth/sessions.ts
  - services/relay/src/admin/auth.ts
  - services/relay/src/admin/routes.ts
  - services/relay/src/admin/telemetry.ts
  - services/relay/src/routes/account.ts
  - services/relay/src/routes/devices.ts
  - deploy/synapse/entrypoint.py
  - deploy/synapse/dayflow_policy/__init__.py
  - deploy/synapse/dayflow_policy/lookups.py
  - deploy/synapse/dayflow_policy/private_api.py
  - deploy/synapse/dayflow_policy/structure.py
  - deploy/synapse/dayflow_policy/to_device.py
  - deploy/synapse/contract/policy-requests.json
  - deploy/apache/matrix.dayflow.my.conf.example
  - deploy/apache/relay-internal-block.conf.example
  - deploy/docker/docker-compose.messenger-test.yml
findings:
  critical: 1
  warning: 4
  info: 1
  total: 6
status: issues_found
---

# Phase 2: Code Review Report

**Reviewed:** 2026-12-24T20:32:22Z
**Depth:** standard, security first
**Files Reviewed:** 46 (for `server.ts`, `index.ts`, `config.ts`, `auth/`, `admin/`, `routes/` and `crypto/`, only the messenger's changes)
**Status:** issues_found

## Summary

The review covers commit d414bbf. HEAD moved to 334a844 during the review, which adds one test file and no product code.

One person can undo an admin's decision about their age with a single request (CR-01). One choice by a client keeps a line open after a removal (WR-01). The other findings concern reports that cannot be sent, a log that links two people, and a worker that one person can slow down.

"Confirmed" means the path is plain in the code, or was run where stated. Nothing was tested against a live Synapse or Postgres.

## Critical Issues

### CR-01: A person can undo the age band an admin has set, at once and without a review

**File:** `services/relay/src/db/migrations/008_messenger_contacts.sql:373`, with the check at `:306-307`. Same in `memory-safety-store.ts:251`.
**Status:** Confirmed in the code (SQL and memory store agree). Not run.
**Issue:** `messenger_admin_set_age_band` clears `review_since` and leaves `self_changed_at` as it was. `messenger_set_profile` refuses a change only if a review is pending or the person changed the band themselves within 365 days. Only a change *from* 18+ starts a review.

1. A child signs up as 18+. `self_changed_at` is NULL.
2. The child answers "under 13", or an admin learns of the age another way. Messaging is off, pending review.
3. The admin sets 13-15. With the minors setting off, the default, this should keep messaging off.
4. The child sends `PUT /v1/messenger/profile` with `18+`. The answer is `set`, there is no review, and the account can message adults, also by link invite.

With the minors setting on, the same call lifts the rule that an adult and this child need an in-person code. D-22 allows one change by the person, but not against a decision an admin has just made.

A related case needs a person's decision: with minors off, someone who truthfully answers 16-17 is refused and can choose 18+ straight away. D-22 allows this, but the README lists only the retry after an under-13 answer.

**Fix:** Let an admin's decision end self-service. In a new migration if 008 has been applied anywhere, because applied migrations cannot change:

```sql
UPDATE messaging_profiles
SET age_band = p_band, review_since = NULL, self_changed_at = NOW()
WHERE account_id = p_account;
```

This holds for 365 days. A separate `band_locked_at` would hold for good. Consider a review for every self-made change from a minor band to 18+. Change the memory store too, and add a shared case: admin sets 13-15, then the person's change to 18+ is `refused`.

## Warnings

### WR-01: A "group" of two people survives a removal or a block, so the sender chooses whether it works

**File:** `services/relay/src/messenger/policy.ts:148` (`mayWrite`), `:168-177` (`mayCreate`), `:185-190` (`maySend`); `services/relay/src/messenger/room-cleanup.ts:30`
**Status:** Confirmed. `decide` was run in a scratch copy with two adults: creating a group with one invitee is allowed; sending is refused in a direct room after a removal or block, and allowed in a group of the same two after either.
**Issue:** Whoever creates the room chooses its kind.

1. Adult A, a contact of B, creates a room of kind `group` and invites only B. B joins.
2. B removes A.
3. The cleanup job skips the room because it is not `direct`. A's messages and room keys still reach B without limit.

After a block, the policy allows A's messages too, and only B's ignore list hides them. The README describes shared groups of adults after a *block* (D-30). It does not mention removal, or that two people alone can be a "group". Pairs with a minor are not affected.

**Fix:** Treat a group whose members are only these two as a direct room. In `maySend`:

```ts
if (roomKind === 'direct' || members.length <= 2) {
  return members.length === 2 && others.every((p) => mayContact(who, user, p));
}
```

In `planCleanup`, also leave groups in which nobody but the two is joined or invited. Decide what a group with one member, or one deleted member, may do: the snippet refuses both. A third account of A's own would still keep a group open, which is the D-30 limit. Name it in the README, for removal as well.

### WR-02: The reported person can write messages that cannot be reported

**File:** `services/relay/src/messenger/reports.ts:23`, `:31`, `:45`
**Status:** Confirmed in the code. `reports.test.ts:69` asserts the refusal of `mxc://`.
**Issue:** A report is refused as a whole if any chosen message contains `mxc://` or is longer than 8192 characters. The sender controls both.

1. A sends B a threat that ends in `mxc://x`, or pads it to 9000 characters.
2. B selects it and reports it. The answer is 400 `INVALID_REQUEST`, with no reason.
3. B can only report it by leaving that message out or altering the evidence.

The README says that links to files are refused, but not that this lets a sender block a report.

**Fix:** Keep the text and make the link useless, for example by having the client send `mxc[:]//` under a rule that the report format names, with a flag on that message such as `isAltered: true`. Do the same for length, with `isShortened: true`. At the least, answer with a separate code so that a client can do this and tell the person.

### WR-03: The relay's log links the two people of a contact, and the admin request log shows who blocked someone and when

**File:** `services/relay/src/messenger/contact-routes.ts:96-100`, `:257-271`, `:284`; `services/relay/src/logger.ts:68-75`; `services/relay/src/admin/telemetry.ts:485`
**Status:** Confirmed in the code. Not run.
**Issue:** Both people see the same contact ID, and it is in the path. At the default level `info`, Fastify logs each request with its full URL and address.

1. B accepts: `POST /v1/messenger/contacts/<id>/accept` from address 1.
2. A later removes the contact: `DELETE /v1/messenger/contacts/<id>` from address 2.
3. The log now ties two addresses to one contact.

Separately, `http_request_logs` stores the account ID, time and route pattern. Every admin can see that an account called `POST /v1/messenger/blocks` at a given time. The profile and report routes were taken out of both logs for this reason. These were not, and the README names only the Apache log.

**Fix:** Set `logLevel: 'error'` and `isUnrecorded: true` for all routes in `CONTACT_ROUTES`, in `options()`. Add these paths to the README's advice on the Apache log.

### WR-04: One person's slow jobs hold up the room cleanup of everybody

**File:** `services/relay/src/messenger/room-worker.ts:51-62`; `services/relay/src/messenger/queue-loop.ts:50-55`; `services/relay/src/messenger/matrix-client.ts:13`
**Status:** The structure is confirmed. That a person can make their own sync this slow is suspected, not tested.
**Issue:** The loop claims 10 jobs, runs those of one person one after another, and claims nothing more until all have ended. A job may wait 15 seconds for the sync alone.

1. X joins or creates very many rooms. `mayCreate` allows a group without invitees, and nothing limits rooms per person except Synapse's rate.
2. X blocks 10 people. Each job runs into the sync timeout, so the batch takes over 150 seconds. The jobs come back after at most 30 seconds, without end.
3. Meanwhile B blocks A. The policy refuses A's direct messages at once, but B's rooms are not left and A is not on B's ignore list. In a shared group of adults, that list is the only thing that hides A's messages.

**Fix:** Claim at most one job per actor in a batch, and claim again as each one ends rather than after the whole batch. Let the delay for jobs that keep failing grow well beyond 30 seconds, and log a count of jobs over some number of attempts.

## Info

### IN-01: A report within the stated limits can be too large to send

**File:** `services/relay/src/messenger/report-routes.ts:13`; `services/relay/src/messenger/reports.ts:21-23`
**Status:** Confirmed by the numbers.
**Issue:** 50 messages of 8192 characters are 409,600 characters, but the body may hold 262,144 bytes. The answer is the general `INVALID_REQUEST`.
**Fix:** Raise the body limit to fit the schema, or give this case its own code so that a client can split the report.

## Checked without a finding

- **Races:** block, unblock, removal, redemption and acceptance take the pair lock and then read again. Limits for invites, wrong codes and reports hold under parallel requests, because the account lock comes first. A failed attempt is stored, because a refusal returns and commits.
- **Database rights:** every function in 008 and 009 has a fixed `search_path`, helpers are not granted, and the tables have RLS without a policy or grant. The init script gives `dayflow_app` no default rights on tables.
- **Tokens:** links have 256 random bits. Codes have 50, live 5 minutes and allow 5 wrong tries per hour and account. Only an HMAC is stored.
- **Module:** every error, timeout, cancellation or malformed answer becomes a refusal, or a 503 for to-device messages.
- **Synapse 1.167.1 source:** room upgrades reach `user_may_create_room` without a preset, so they are refused. Membership changes in one room take turns. The shared-room cache is cleared on membership changes. A receipt needs an existing event, so it carries no free text.
- **Reports:** the content reaches no list, error or log that I found. A purge and a new hold wait for each other and check again.

## Not covered

- Nothing was run against Postgres, Synapse or Apache. Lock order and deadlocks were judged by reading.
- The memory stores were read only where they bear on a finding. Tests were used as evidence, not reviewed. `deploy/synapse/testing/policy_stub.py` was not reviewed.
- Timing differences were judged by reading, not measured.
- Of the Synapse source, only the paths named above were read, not every endpoint that the proxy lets through.
- Phase 1 code (007, session start, revocation) was read for its links to Phase 2, not reviewed again in full.

---

_Reviewed: 2026-12-24T20:32:22Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_
