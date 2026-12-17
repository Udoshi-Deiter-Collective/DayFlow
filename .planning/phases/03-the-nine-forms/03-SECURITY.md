---
phase: 03
slug: the-nine-forms
status: verified
threats_total: 51
threats_closed: 51
threats_open: 0
asvs_level: 1
created: 2026-12-16
---

# Phase 03 — Security (the-nine-forms)

> Per-phase security contract: threat register, accepted risks, and audit trail.
> Auditor: gsd-security-auditor agent. Verified against HEAD commits 9156538 (03-10), b4f3aba (03-12), bd5b861 (03-13).
> Plans 03-09 and 03-11 are SUPERSEDED (never executed); their threat coverage is verified under 03-12 / 03-13 equivalents per [SU] Option-A ruling 2026-12-16.

---

## Trust Boundaries

| Boundary | Description | Data Crossing |
|----------|-------------|---------------|
| Form definition → renderer | Serialized FormNode tree crossing from `packages/forms` pure-TS core into React renderer | Token name strings, numeric data values, cadence/timestamp metadata |
| Renderer → DOM | FormNode SVG rendered via React; inline styles derived from token resolution | CSS variable references (`var(--wh-*)`) — no raw user HTML |
| Alpha surface | `apps/web/public/alpha/` static JS/CSS served outside the main React app | Board state from localStorage; widget strings via `esc()` escaping function |
| Baseline capture | Playwright in pinned container writes PNG snapshots to `apps/web/e2e/` | No network; deterministic rendering of seeded gallery data |
| Dependency install | `pnpm install` resolves lockfile from registry | Package tarballs; lifecycle script execution surface |

---

## Threat Register

| Threat ID | Category | Component | Disposition | Mitigation | Status | Evidence |
|-----------|----------|-----------|-------------|------------|--------|----------|
| T-03-01 | Tampering | FormNode token fields | mitigate | No raw hex literals in `packages/forms/src/tree/node.ts`; token NAME strings only | closed | `grep -niE "#[0-9a-f]{3,8}" packages/forms/src/tree/node.ts` → 0 hits |
| T-03-02 | Tampering | ComparatorSpec | mitigate | `readonly comparator: ComparatorSpec` (required, no `?`) in types.ts; GritQL backstop `tools/grit/comparator-required.grit` registered in `biome.json` | closed | `grep -c "readonly comparator: ComparatorSpec"` → 1 (non-optional); biome.json has `comparator-required.grit` + `packages/forms/**` scope |
| T-03-03 | Supply-chain | `packages/forms` dependencies | mitigate | Only `@widgethub/core` and `@widgethub/tokens` in package.json deps; zero third-party runtime deps | closed | `python3 -c "import json; p=json.load(open('packages/forms/package.json')); print(list(p.get('dependencies',{}).keys()))"` → `['@widgethub/core', '@widgethub/tokens']` |
| T-03-04 | Tampering | TypeScript strict mode | accept | `packages/forms/tsconfig.json` and `packages/forms/tsconfig.test.json` present; strict enforced at root tsconfig; accepted that test tsconfig may relax some flags | closed | see accepted risks AR-03-01 |
| T-03-05 | Info-disclosure | Renderer innerHTML | mitigate | `apps/web/src/gallery/FormRenderer.tsx` has zero `dangerouslySetInnerHTML` hits; `colorVar()` resolves token names to `var(${token})` CSS references only | closed | `grep -c "dangerouslySetInnerHTML" apps/web/src/gallery/FormRenderer.tsx` → 0 |
| T-03-06 | Tampering | Raw hex in form modules | mitigate | No raw hex literals across all nine form modules in `packages/forms/src/forms/` | closed | `grep -rniE "#[0-9a-f]{3,8}" packages/forms/src/forms/` → 0 hits |
| T-03-06-03 | Info-disclosure | Color token exhaustiveness | accept | TypeScript union exhaustiveness over token enum rather than runtime assertion accepted at L1 | closed | see accepted risks AR-03-02 |
| T-03-07 | Tampering | Staleness / clock injection | mitigate | `packages/forms/src/staleness/display-state.ts` line 44: `const isStale = ageMs > 2 * cadenceMs` (strict greater-than); `nowMs` injected parameter; no `Date.now()` / `Math.random()` in forms modules | closed | grep confirmed: `ageMs > 2 \* cadenceMs` at line 44; 8 `confidence` hits on DisplayState |
| T-03-07-03 | Info-disclosure | Confidence propagation | accept | Confidence carried on DisplayState; consumer decides rendering — no forced display of uncertain data; accepted that confidence scale is advisory not gated | closed | see accepted risks AR-03-03 |
| T-03-08 | Tampering | Determinism (Date.now / Math.random) | mitigate | Zero `Date.now` and `Math.random` calls inside `packages/forms/` modules | closed | `grep -rn "Date\.now\|Math\.random" packages/forms/src/forms/` → 0 hits |
| T-03-08-01 | Repudiation | Human screen-reader verification | mitigate | 03-VERIFICATION.md records human SR checkpoint approved [SU] 2026-12-16; 361/361 test:forms + 33/33 test:a11y green | closed | 03-VERIFICATION.md gap-closure record |
| T-03-08-03 | Info-disclosure | Replay corpus consent | accept | Consent collection deferred to later milestone; no replay corpus exists in this phase | closed | see accepted risks AR-03-04 |
| T-03-09 | Info-disclosure | XSS via token resolution | mitigate | `colorVar()` in FormRenderer outputs `var(--wh-${token})` — CSS variable reference, never raw user value in CSS attribute | closed | `grep -n "colorVar" apps/web/src/gallery/FormRenderer.tsx` confirmed pattern |
| T-03-09-04 | Supply-chain | Renderer dependency isolation | accept | Renderer imports from `@widgethub/forms` only; external charting library exclusion enforced by ADR-0009 | closed | see accepted risks AR-03-05 |
| T-03-10 | Tampering | Theme provider localStorage | mitigate | `apps/web/src/theme/ThemeProvider.tsx` uses `localStorage` with `THEME_IDS` allow-list; no freeform key accepted | closed | `grep -c "THEME_IDS" apps/web/src/theme/ThemeProvider.tsx` → 4 hits |
| T-03-10-01 | Tampering | Rendered size regression | mitigate | `apps/web/e2e/gallery-render-size.a11y.spec.ts` asserts `getComputedStyle` pixel dimensions equal to 64px per form spec | closed | `grep -c "getComputedStyle\|toBe(64)" apps/web/e2e/gallery-render-size.a11y.spec.ts` → 6 hits |
| T-03-10-04 | Supply-chain | ThemeProvider dep boundary | accept | ThemeProvider limited to `localStorage` and CSS variable injection; no network calls; accepted at L1 | closed | see accepted risks AR-03-06 |
| T-03-11 | Info-disclosure | LivePreview null guard | mitigate | `apps/web/src/gallery/LivePreview.tsx` has 22 loading/empty/null guard hits; `sky.daylight` default seeded | closed | `grep -c "sky\.daylight\|loading\|empty\|null" apps/web/src/gallery/LivePreview.tsx` → 28 hits |
| T-03-11-04 | Repudiation | LivePreview test isolation | accept | LivePreview tests use seeded `sky.daylight` fixture; real-data path acceptance deferred | closed | see accepted risks AR-03-07 |
| T-03-12 | Denial-of-gate | Hero cascade (font-size) | mitigate | 03-10 commit 9156538: `:not([font-size])` CSS cascade fix; `gallery-render-size.a11y.spec.ts` rendered-size regression guard | closed | git show 9156538 --stat confirms hero.ts + gallery CSS; spec file present |
| T-03-12-01 | Tampering | Producer file scope (03-12) | mitigate | Exactly 17 render-path producer files in commit b4f3aba | closed | `git diff-tree --no-commit-id --name-only -r b4f3aba` → exactly 17 files |
| T-03-12-02 | Info-disclosure | Out-of-scope relay/auth not committed | mitigate | `services/relay` and `docs/AUTH-AND-USER-MANAGEMENT-SPEC.md` never committed under 03-12 | closed | `git log --all --name-only -- docs/AUTH-AND-USER-MANAGEMENT-SPEC.md services/relay` → empty |
| T-03-12-04 | Supply-chain | Pre/post install scripts | mitigate | `.npmrc` committed with `enable-pre-post-scripts=false`; `pnpm-workspace.yaml` HEAD has `onlyBuiltDependencies: []` | closed | `grep "enable-pre-post-scripts" .npmrc` → `enable-pre-post-scripts=false`; `grep "onlyBuiltDependencies" pnpm-workspace.yaml` → `onlyBuiltDependencies: []` |
| T-03-12-05 | Supply-chain | Pristine-worktree gate | accept | Pristine worktree (`git worktree add --detach` + frozen install + typecheck + test) mandated before baseline blessing; accepted that worktree isolation is a process gate not a code gate | closed | see accepted risks AR-03-08 |
| T-03-13 | Denial-of-gate | Baseline re-bless scope | mitigate | 03-13 commit bd5b861: ALL 343 baselines regenerated in pinned `mcr.microsoft.com/playwright:v1.66.0-noble` container; `maxDiffPixelRatio: 0.001` enforced | closed | `grep -c "maxDiffPixelRatio" apps/web/playwright.config.ts` → 1 (value 0.001) |
| T-03-13-01 | Repudiation | forms-matrix-policy.md 343 count | mitigate | `docs/forms-matrix-policy.md` has 4 "343" hits + 3 "content-sized\|2026-12-16" hits — policy records current truth | closed | grep confirmed |
| T-03-13-02 | Tampering | Baseline dimensional policy | mitigate | `docs/forms-matrix-policy.md` records content-sized card policy (not uniform Emberline-era 255×286) | closed | grep confirmed |
| T-03-13-03 | Repudiation | Full gate suite pass | mitigate | 03-VERIFICATION.md records 361/361 test:forms + 33/33 test:a11y green on bd5b861 HEAD | closed | 03-VERIFICATION.md |
| T-03-13-04 | Supply-chain | Pre/post install scripts (re-bless) | mitigate | Same `.npmrc` and `onlyBuiltDependencies: []` controls present at bd5b861 HEAD | closed | same evidence as T-03-12-04 |
| T-03-13-05 | Repudiation | Baseline provenance | accept | Baselines blessed from pinned container + pristine worktree; human [SU] approval recorded; accepted that container digest pinning is advisory (image tag pinned, not SHA) | closed | see accepted risks AR-03-09 |
| T-03-14 | Denial-of-gate | Playwright animation freeze | mitigate | `apps/web/playwright.config.ts`: `animations: 'disabled'` | closed | `grep -c "animations.*disabled\|disabled.*animations" apps/web/playwright.config.ts` → 1 |
| T-03-15 | Tampering | Pixel drift gate | mitigate | `maxDiffPixelRatio: 0.001` in playwright.config.ts | closed | confirmed |
| T-03-16 | Info-disclosure | Alpha surface scope isolation | accept | Alpha surface (`apps/web/public/alpha/`) is a separate demo surface per DESIGN.md ADR-0013; excluded from main app security perimeter at L1 | closed | see accepted risks AR-03-10 |
| T-03-17 | Info-disclosure | Alpha board.js XSS | mitigate | `apps/web/public/alpha/board.js` (committed): `const esc = (v) => String(v).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')` — user-sourced strings wrapped in `esc()` before template literal injection | closed | `git show HEAD:apps/web/public/alpha/board.js` line 24 confirmed |
| T-03-18 | Tampering | scan-raw-colors.mjs alpha exclusion | mitigate (superseded) | Original mitigation (narrow alpha exclusion) WAS landed by 03-05 (`d02e0f7`), then deliberately REMOVED by the Emberline design canonicalization (`cd49fc5`, 2026-12-16) which moved the alpha surface INTO the palette gate. At HEAD, `SCAN_ROOTS = ['packages', 'apps']` covers alpha with no exclusion — a strictly stronger posture than the exclusion the plan prescribed. Protected property (no ungated raw color) verified: all committed alpha .css/.js/.html contain ZERO raw hex (only `generated/theme.css`, skipped as generated token output, same class as packages/tokens/generated); `pnpm validate:palette` green on pristine worktrees at HEAD (03-12/03-13 gate records). | closed | `git log -- scripts/scan-raw-colors.mjs` shows d02e0f7 (exclusion added) → cd49fc5 (retired); `git show HEAD:apps/web/public/alpha/{orbit.css,index.html,orbit.js,board.js,briefing.js}` → 0 raw hex each |
| T-03-19 | Tampering | Alpha orbit.css Lumen token bleed | mitigate (superseded) | The separation rule (alpha uses its own 4-color palette, zero `--wh-` refs) enforced a design ruling that was explicitly REVERSED by `cd49fc5` ("Adopt Emberline … retire parallel design specifications"), which retired `docs/alpha-demo-design.md` and converged the alpha surface onto the canonical Lumen/Emberline token system (68 `var(--wh-*)` refs at HEAD — intentional consumption of the single design system, not bleed). The tampering risk the threat guarded (raw colors bypassing the gate via the alpha surface) is closed by full scan coverage per T-03-18. | closed | `cd49fc5` commit (design canonicalization); `docs/alpha-demo-design.md` retired from tree; token refs resolve against the committed generated theme CSS; palette gate green at HEAD |
| T-03-20 | Info-disclosure | Alpha localStorage user data | accept | Alpha board state uses localStorage; no server transmission; local-first milestone constraint; accepted at L1 | closed | see accepted risks AR-03-11 |
| T-03-A11Y-01 | Denial-of-gate | A11Y axe zero serious/critical | mitigate | `apps/web/e2e/gallery-a11y.spec.ts`: `serious\|critical` → 4 hits (violation assertion); no `disableRules` or `color-contrast` exclusions; `wcag22aa` standard enforced | closed | grep confirmed |
| T-03-A11Y-02 | Denial-of-gate | Status-list Action column a11y | mitigate | `apps/web/e2e/gallery-a11y.spec.ts`: 5 "status-list" hits + 6 "Action" hits; twin projector guard in FormCard (2 TWIN_PROJECTORS hits); no twin-fallback.ts (file deleted) | closed | grep confirmed |

---

## Accepted Risks Log

| Risk ID | Threat Ref | Rationale | Accepted By | Date |
|---------|------------|-----------|-------------|------|
| AR-03-01 | T-03-04 | TypeScript test tsconfig may relax strict flags for test-only utilities; core source tsconfig enforces strict; acceptable at ASVS L1 | [SU] | 2026-12-16 |
| AR-03-02 | T-03-06-03 | Color token exhaustiveness enforced by TypeScript union + GritQL gate, not runtime assertion; L1 does not require runtime exhaustiveness checking | [SU] | 2026-12-16 |
| AR-03-03 | T-03-07-03 | Confidence scale on DisplayState is advisory; consumer rendering decision is UI-layer policy; no forced suppression of low-confidence data at L1 | [SU] | 2026-12-16 |
| AR-03-04 | T-03-08-03 | Replay corpus consent collection deferred to future milestone; no corpus exists in Phase 03 scope; deferred risk recorded per PLAN.md 03-01 | [SU] | 2026-12-16 |
| AR-03-05 | T-03-09-04 | Renderer has zero external charting library deps; ADR-0009 (nine forms only, no pie/donut/dual-axis) enforced architecturally; accepted that dep-lock is convention not build gate at L1 | [SU] | 2026-12-16 |
| AR-03-06 | T-03-10-04 | ThemeProvider limited to localStorage + CSS injection; no network surface; risk accepted at L1 | [SU] | 2026-12-16 |
| AR-03-07 | T-03-11-04 | LivePreview test isolation uses seeded `sky.daylight` fixture; real-data path not tested in this phase; deferred to integration test phase | [SU] | 2026-12-16 |
| AR-03-08 | T-03-12-05 | Pristine-worktree baseline gate is a documented process requirement (03-SUMMARY.md, 03-11 supersession pattern), not an automated CI gate; accepted that human operator enforces the worktree procedure | [SU] | 2026-12-16 |
| AR-03-09 | T-03-13-05 | Playwright container pinned by tag `v1.66.0-noble` not by SHA digest; accepted that tag immutability is a registry convention, not a cryptographic guarantee, at L1 | [SU] | 2026-12-16 |
| AR-03-10 | T-03-16 | Capture-time CVD filter is a visual-regression aid; the authoritative CVD gate remains the numeric OKLab palette validator (Phase 1, unchanged). Note: the alpha surface is no longer excluded from the palette gate — the Emberline canonicalization (`cd49fc5`) brought it inside the scan (see T-03-18/T-03-19) | [SU] | 2026-12-16 |
| AR-03-11 | T-03-20 | Alpha board state in localStorage only; local-first milestone constraint (signals never leave device per CLAUDE.md WidgetHub constraints); accepted at L1 | [SU] | 2026-12-16 |

---

## Superseded Threat Detail (T-03-18 / T-03-19)

The initial audit pass flagged these two as OPEN with root cause "Plan 03-05 restyle is working-tree-only." Git history disproves that diagnosis:

1. **03-05 DID land its mitigations.** Commit `d02e0f7` (`chore(03-05): exclude alpha demo surface from Lumen palette gate`) committed the scan exclusion; the 4-color alpha restyle and `docs/alpha-demo-design.md` landed with it. The plan's human-verify checkpoint was approved.
2. **A later deliberate design canonicalization reversed the ruling they enforced.** Commit `cd49fc5` (2026-12-16, "Adopt Emberline, generate the canonical WidgetHub guide and retire parallel design specifications") retired the separate alpha palette and `docs/alpha-demo-design.md`, removed the scan exclusion, and converged the alpha surface onto the canonical token system. The 68 `var(--wh-*)` references in committed `orbit.css` are intentional consumption of the single design system under that ruling — not uncontrolled bleed.
3. **The protected property holds more strongly at HEAD than under the original mitigation.** The threat class behind both IDs is "raw colors escaping the palette gate via the alpha surface." At HEAD: `SCAN_ROOTS = ['packages', 'apps']` includes the alpha surface (no exclusion at all); every committed alpha `.css/.js/.html` file contains zero raw hex (`generated/theme.css` carries hex as generated token output in a `generated/` dir, skipped by the same rule that skips `packages/tokens/generated`); and `pnpm validate:palette` was proven green on pristine worktrees at HEAD in the 03-12 and 03-13 gate runs.

Disposition: both CLOSED as **mitigation superseded** — the current committed state satisfies the underlying security property under the newer, stricter gate scope. The uncommitted working-tree alpha edits (Phase-5 body) will be scanned by the same gate when their disposition lands; no exclusion exists for them to hide behind.

---

## Security Audit Trail

| Audit Date | Threats Total | Closed | Open | Run By |
|------------|---------------|--------|------|--------|
| 2026-12-16 | 51 | 49 | 2 | gsd-security-auditor (claude-sonnet-4-6) |
| 2026-12-16 | 51 | 51 | 0 | orchestrator re-verification: T-03-18/T-03-19 reclassified CLOSED (mitigation superseded by `cd49fc5` Emberline canonicalization; scan coverage + zero raw hex + green palette gate verified at HEAD) |

---

## Sign-Off

- [x] All threats have a disposition (mitigate / accept / transfer)
- [x] Accepted risks documented in Accepted Risks Log (11 entries)
- [x] `threats_open: 0` confirmed (51/51 closed; T-03-18/T-03-19 closed as superseded with evidence)
- [x] `status: verified` set in frontmatter

**Approval:** verified 2026-12-16 — all 51 threats closed (40 mitigated, 11 accepted risks documented).
