## What and why

<!-- One paragraph. Link the requirement ID (e.g. FOUND-02) or the issue. -->

## Definition of Done

Proven by CI (see [CircleCI checks](../.circleci/README.md)):

- [ ] `lint`, `typecheck`, `build` green
- [ ] `boundaries` green — no named package-boundary violation
- [ ] `palette` green — the validator passes on all four theme surfaces
- [ ] `unit` green
- [ ] `visual` green, or baselines intentionally rebaked (explain below)
- [ ] `a11y` green — zero serious or critical axe violations
- [ ] `perf` green — the bundle ceiling holds
- [ ] `security` green — no secrets, no high advisories, no install scripts
- [ ] `integration` and `relay-database` green
- [ ] `ci-ok` green

Yours to confirm:

- [ ] `docs/` updated in the same PR
- [ ] An ADR written if the decision is architectural
- [ ] Strings externalized and reviewed for reading level (9th grade; 7th for alerts)
- [ ] A human has looked at the rendered result
- [ ] Commits are signed off (`git commit -s`) and conventionally formatted

## Boundaries

- [ ] This PR implements nothing on the non-mergeable list in [`docs/CONTRIBUTING.md`](../docs/CONTRIBUTING.md) section 1
- [ ] No new chart type; no naked number

## Gate configuration changes

<!-- If this PR changes palette-baseline.json, palette-exemptions.json, perf-budgets.json, or any
     visual baseline, name which and justify it. These files are the gates' own configuration and
     are therefore the gates' softest target — a reviewer should see the justification, not discover
     the change. Leave this section empty only if the PR touches none of them. -->
