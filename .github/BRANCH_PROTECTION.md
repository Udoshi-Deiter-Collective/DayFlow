# Branch protection for main

Require the successful CircleCI workflow and all suite statuses on the PR head.
Use the exact contexts reported by the GitHub OAuth integration. Check both endpoints
after the first build because check runs and commit statuses have different names.

```bash
gh api repos/{owner}/{repo}/commits/HEAD/status --jq '.statuses[].context'
gh api repos/{owner}/{repo}/commits/HEAD/check-runs --jq '.check_runs[].name'
```

Replace HEAD with the tested commit SHA. The CircleCI job `ci-ok` depends on every
suite defined in [the workflow](../.circleci/config.yml), including the mobile alpha
check after all ten accessibility shards. Confirm a failed suite blocks the merge.
Branch protection requires a GitHub plan that supports it for private repositories.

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

### DCO

Require sign-off on each commit under [the contribution policy](../docs/CONTRIBUTING.md).
Review sign-offs manually until a DCO check is installed.
