# Branch protection contract for `main`

> **This is NOT applied automatically.** No git remote existed when Phase 1 was built, so branch
> protection could only be *specified* here, not configured. A maintainer must apply it in repository
> settings — or with the `gh api` call at the bottom of this file — the day a remote exists. Until
> then, the ten CI suites run but nothing *requires* them to pass before merge.

The single most common way a required-check configuration fails is a **name mismatch**: if the
strings below do not match the `name:` values in `.github/workflows/ci.yml` character for character,
GitHub silently treats the configured name as a check that never reports, and protection guards
*nothing* while appearing configured. The names here are transcribed from `ci.yml`; keep them in sync.

## Required status checks

All eleven must be green before `main` accepts a merge. The first ten are the suite jobs; `ci-ok` is
the aggregator that fails if any suite was skipped or cancelled.

```
lint
typecheck
boundaries
palette
unit
build
visual
a11y
perf
security
ci-ok
```

`ci-ok` is required *in addition to* the ten, not instead of them. Requiring it alone would let a
suite that GitHub never scheduled (a renamed job, a workflow parse error) pass as "not failing"; it
is the belt, the ten are the braces. Two suites came later, `integration` and `relay-database`: they
are required through `ci-ok`, whose `needs:` list names them, so the settings need no change.
Conversely, requiring only the ten would let a *newly added* suite be forgotten — `ci-ok` catches that
because its `needs:` list is updated in the same PR that adds the job.

## Settings

| Setting | Value | Why |
|---|---|---|
| `strict` | `true` | Require branches to be up to date before merging. A stale branch can pass every gate against an old base and still break `main` after merge. |
| Required approving reviews | `1` | See the two-maintainer note below. |
| `dismiss_stale_reviews` | `true` | A new push invalidates a prior approval — the thing approved is no longer the thing merging. |
| `enforce_admins` | `true` | The gates apply to maintainers too; a project holding people's financial connections has no "trusted enough to bypass" tier. |
| `required_linear_history` | `true` | Trunk-based with short-lived branches (PRD §22.4) makes linear history the right default and keeps `git bisect` meaningful across the engine's determinism work. |
| `allow_force_pushes` | `false` | A force-push to `main` can erase the audit trail the gate-configuration justifications depend on. |
| `allow_deletions` | `false` | `main` is not deletable. |

### Reviews — a process commitment Phase 1 cannot mechanise

`docs/CONTRIBUTING.md` §8 states that **two maintainers hold merge rights** (no single-maintainer bus
factor on a project holding people's financial connections), and that **any PR touching `finance.*`,
`health.*`, `email.*`, or `location.*` scopes gets a second reviewer and a security pass.** GitHub's
`required_approving_review_count: 1` cannot express "two reviewers *for these scopes only*"; that
rule is enforced by the maintainers, not the platform, and is recorded here so it is not quietly
dropped. A `CODEOWNERS` file scoping those paths to both maintainers is the mechanisation to add once
the team and the directories exist.

### DCO — a twelfth check to add once a remote exists

`docs/CONTRIBUTING.md` §7 requires DCO sign-off (`git commit -s`) on every commit. A DCO status check
(e.g. the DCO GitHub App, or a pinned action) should be added as a **twelfth required check** the day
a remote exists. Phase 1 documents the requirement without being able to enforce it mechanically;
until the check is wired, sign-off is a review responsibility.

## Applying it

Once `Udoshi-Deiter-Collective/DayFlow` has a remote, a maintainer with admin rights runs (copy-paste; the check
list is already filled in):

```bash
gh api -X PUT repos/Udoshi-Deiter-Collective/DayFlow/branches/main/protection \
  --input - <<'JSON'
{
  "required_status_checks": {
    "strict": true,
    "checks": [
      { "context": "lint" },
      { "context": "typecheck" },
      { "context": "boundaries" },
      { "context": "palette" },
      { "context": "unit" },
      { "context": "build" },
      { "context": "visual" },
      { "context": "a11y" },
      { "context": "perf" },
      { "context": "security" },
      { "context": "ci-ok" }
    ]
  },
  "enforce_admins": true,
  "required_pull_request_reviews": {
    "dismiss_stale_reviews": true,
    "required_approving_review_count": 1
  },
  "restrictions": null,
  "required_linear_history": true,
  "allow_force_pushes": false,
  "allow_deletions": false
}
JSON
```

After applying, confirm the contexts resolved (a mismatch shows as "Expected — Waiting for status"
that never clears):

```bash
gh api repos/Udoshi-Deiter-Collective/DayFlow/branches/main/protection/required_status_checks \
  | jq -r '.checks[].context'
```

The list that command prints must equal the eleven names above, exactly.
