# WidgetHub design system consolidation plan

**Status** — All four design decisions accepted on 16 December 2026. Phase 1 is underway. Production defaults and validation gates remain unchanged.

## What we are building

Use **WidgetHub** as the name people search for. Give builders one entry point at [the root DESIGN.md](../DESIGN.md). Emberline supplies the visual language and component states. Lumen supplies the rules for reading data. Orbit supplies the spatial interaction that makes WidgetHub recognizable. These responsibilities describe sections within one system.

Consider a person checking the weather before leaving for work. They see a forecast and local headlines together, rotate Weather to the front, compare six hours of rain probability, open the forecast, and return to the same orientation. Emberline defines the button, focus ring, reading surface and form controls. Lumen defines the time reference, probability scale and forecast label. Orbit keeps the rest of the day visible. This is the first acceptance scenario.

## Approved direction

[ADR-0013](adr/README.md#adr-0013) records the four decisions and amends the alpha scope ruling. Use Emberline with Source Sans 3 and the colorful 3D orbit. Default the demo to a dark workspace with a light reader and offer explicit light and dark modes. Generate the guide’s token reference and the standalone demo assets from the typed product registry.

**Next deliverable** — A reproducible baseline for comparing the current demo with the first Emberline prototype. Preserve the supplied source and capture the fixtures listed in phase 1 before changing the interface.

## Source audit and disposition

| Current source | Carry forward | Resolve or retire |
| --- | --- | --- |
| [Emberline](emberline-DESIGN.md), YAML lines 1–599 and implementation guidance | Warm light and dark pairs, component anatomy, states, spacing, radius, focus, keyboard, reduced motion, feedback, table and modal behavior | Its admin audience, generic sidebar, card grid and four-series chart recipe do not describe the Orbit home screen. Translate the examples to WidgetHub tasks. Preserve the supplied original with its provenance in version control. |
| [Lumen](DESIGN_SYSTEM.md), nine forms through token implementation | Form selection, comparators, marks, status, degradation, confidence, quantitative color validation and generated artifacts | Move all rules into the relevant canonical sections. Retire its role as the everyday UI style guide. Keep legacy theme IDs and their actual rendered values. |
| [Root brief](../DESIGN.md), sections 1–9 | Young audience for the demo, scan and focus, 3D geometry, real assets, sample labeling, controls, reading return, editorial restraint and agent checks | Replace the copied palette, abbreviated form definitions and competing visual defaults. Keep the nine English headings in order and the demo’s exclusions on onboarding, stock imagery and invented endorsements. |
| [Alpha ruling](alpha-demo-design.md), including the final scope amendment | Standalone distribution, narrow validation boundary, escaped publisher text, HTTPS links and rejection of stale flat-orbit acceptance tests | Replace only the approved isolation clauses. Keep the decision history in the ADR. Retire the repeated color list and the obsolete two-ellipse and Barlow tests. |

The supplied Emberline file is untracked at review time. Preserve its exact bytes before turning any path into a redirect. SHA-256 `84c853e19786009db59151e8b9b1e64b2820fad86301517db1d2bd2967ff9103`. The original has 78 colors, 15 typography roles, 8 radii, 16 spacing/layout entries and 98 component entries including variants. Its internal brace references resolve. A valid reference alone does not establish a complete theme.

### Concrete findings

- **Brand and charts.** The [PRD, §§8.4–8.9](WidgetHub-PRD.md) and [Theme type](../packages/tokens/src/types.ts) tie the data accent to slot one. Slot two is already orange. Introduce a separate UI action token. Keep the existing data accent bound to slot one and audit each use of `--wh-accent` by purpose. Preserve the 8-slot order and the non-color cues. The seven topic hues are navigation identities, never a new chart palette.
- **Contrast.** Measured Ember Orange with Emberline’s dark label is 6.30:1, with white 3.09:1, and against warm canvas 2.84:1. Use dark labels. Where an orange shape carries state on warm canvas, add a contrasting boundary or check and test the actual adjacent surfaces. Test controls, focus, chart marks and text separately. The light pressed button with dark text measures 4.60:1, leaving little room for opacity changes.
- **Theme completeness.** Resolve `primary-strong` to `dark-primary` in dark contexts and map `tertiary-container` to `dark-info-container`. Specify dark mappings for `surface-container-low` and `on-background`. Verify inherited states such as outline hover, selected rows, ghost buttons, disabled fields and overlays. Generate a state-by-mode inventory. Store shadows, breakpoints, motion and focus from prose as typed roles. Treat the `columns` count separately from lengths.
- **Product requirements.** The PRD governs product behavior. Align §§8–9 and WH-020–032 with the decision. Keep the closed nine forms, exactly one comparable hero on a quantitative board, table alternatives, confidence states, focus lock and the ban on looping motion. A navigation sphere conveys selection. Its depth never represents importance or magnitude. The demo audience is narrower than the product audience.
- **Enforcement.** [The scanner](../scripts/scan-raw-colors.mjs) excludes alpha and scans only TypeScript, TSX and CSS. Removing the prefix alone would miss canvas colors in `orbit.js`. [The packager](../scripts/package-web-alpha.mjs) currently embeds a specific stylesheet, scripts, two font files and license notices. Both need deliberate migration tests.

### Feasibility test

On an isolated build of commit `4481f1f`, the existing emitter check and all four palette checks passed under the current exemption. For each mode, I copied the corresponding Lumen theme in memory, set chart/page to Emberline surface/background, and mapped primary, secondary and muted ink to on-surface, variant and disabled. I ran `validateTheme` once with the original ramp and once with both accent and slot one set to Ember Orange. The muted mapping was only a test input.

| Trial | Light | Dark |
| --- | --- | --- |
| Emberline surfaces, existing data ramp | Only the known yellow/magenta tritanopia finding, 7.50 | Same finding, 6.06 |
| Also replace slot one with Ember Orange | Slots 1–2 score 3.81 for normal vision and 3.22 / 1.73 / 5.66 for protanopia / deuteranopia / tritanopia | Slots 1–2 score 7.28 for normal vision and 2.91 / 4.99 for protanopia / deuteranopia |

Minimum separation is 15 for normal vision and 8 for simulated deficiencies. This trial covers blocking palette rules only. It does not certify a new theme, report-only metrics, screenshots or interactive states. Review the wildcard exemption in [ADR-0011](adr/README.md#adr-0011) explicitly for new IDs. Do not broaden it or lower the thresholds.

## The canonical guide

Keep these exact top-level sections. Use nested headings and stable anchors so the SDK, examples and agents can link directly to a rule.

| Section | Content owned here |
| --- | --- |
| 1. Visual Theme & Atmosphere | Product purpose, audience by surface, newsroom and planetarium comparison, examples of successful scanning and focus |
| 2. Color Palette & Roles | Generated token reference, paired themes, action, selection, topic, chart and status roles, contrast and color-vision checks |
| 3. Typography Rules | Family, role and weight matrix by viewport, live numbers, proportional hero and stat values, aligned tabular values |
| 4. Component Stylings | Emberline controls and state tables, Orbit and reader, nine Lumen forms, hero, marks, comparator and table alternative for each, optional approved human content |
| 5. Layout Principles | Shell, board, orbit, reading and editing compositions, density, source hierarchy, stable positions on refresh |
| 6. Depth & Elevation | Surface hierarchy, perspective, occlusion, input, motion and reduced motion |
| 7. Do's and Don'ts | Existing appearance, movement and copy restrictions with explicit scope for control radii and overlay elevation |
| 8. Responsive Behavior | Shell and Orbit thresholds, hit targets, 320px reflow, degradation by form and input alternatives |
| 9. Agent Prompt Guide | Editing boundary, examples, commands, unchanged copy and destinations, data safety, release checklist and final section 7 review |

Give every former normative rule one destination or a recorded retirement reason. Keep one definition of each value. In code review, an edited generated block must fail a reproducibility check. The PRD retains outcomes, the ADR retains rationale, and tests retain executable examples. None should repeat editable visual specifications.

## How the rules work together

| Design choice | Rule to test in the first specimen |
| --- | --- |
| Orange | Use Emberline’s primary fill `#FF5C16` with `#1A0800` text for one primary action. Give current selection its own container and focus ring. Remove the competing crimson-orange accent and optional headline underline. Distinguish selection, keyboard focus and urgency simultaneously. |
| Visual richness | Keep the rotating stipple, perspective grid, labeled topic marks, source photography and forecast probability bars. Derive the globe colors from an approved instrument palette and test each mark on the actual globe. Use a stable assignment per topic, with a symbol and equivalent index entry. Never recolor by rank. |
| Component geometry | Apply the 6px control, 8px contained panel and 12px modal roles. Keep editorial rows flat and tightly spaced. Use tonal layers in dark mode and restrained elevation for light overlays. Keep gradients, glow, glass and looping effects out. |
| Layout | Adopt the 2/4px rhythm, 12-column shell and 24px default gutter. Use compact 12px gaps inside the instrument. Retain the 1100px three-region threshold and 760px phone threshold for Orbit until screenshot comparisons support a change. Test the 1280px shell cap against the current wide instrument before enforcing it. |
| Reading density | Preserve explicit subject, source, age and actionable detail. Allow two-line summaries in the index and full titles on focus. Keep the six-hour horizon and short related list. A mobile reader should see the headline before a repeated image. |
| Forms and figures | Use Emberline’s roles for the shell. Keep Lumen’s 48px minimum quantitative hero, proportional standalone values, tabular aligned comparisons, 4px data ends, 2px gaps and surface rings. Preserve the baseline band, forecast texture or dashed data marks, solid grids, provisional state under seven observations, and stale age at twice cadence. |
| Status | Emberline success, error, warning and info describe UI feedback. Lumen good, warning, serious and critical describe data state. Use separate names and always include an icon and text. A negative price movement alone does not establish harm. |
| Motion and access | Emberline 120/200/240ms for control states, menus and overlays. Retain 150/220/320ms for data state, layout and board settling. Direct manipulation tracks the pointer. Reduced motion removes inertia and animated travel. Provide an equivalent index with 44px touch targets, accessible names, visible focus, keyboard navigation and return focus. |

## Execution sequence

Each numbered item is a reviewable change. Complete the first two before changing defaults.

### 1. Preserve the baseline — design lead and product owner

- [x] Record the four approved decisions and amend the alpha ruling in [ADR-0013](adr/README.md#adr-0013).
- [ ] Preserve the supplied Emberline file unchanged in version history and verify its checksum against the source audit.
- [ ] Capture current desktop, tablet, phone, editor, detail and offline states with fixed local fixtures. Include long titles, failed imagery, a price delta, an old forecast and a sample story. Capture the current set of theme IDs and visual tests. Use a clean checkout so unrelated snapshot work stays separate.
- [ ] Create a checklist keyed to the four source headings and WH-020 through WH-032. Assign each rule to a target heading, test or explicit retirement. Identify the matching PRD changes, especially §§8.8–8.9, before changing product typography or token semantics.

**Exit** — Approved decisions and a recoverable baseline. During migration, apply ADR-0013 wherever it supersedes the original alpha ruling.

### 2. Compare a small working prototype — design and frontend

- [ ] Prototype just the local-news → Weather → forecast → return flow and the interest dialog. Compare the current UI with the proposed Emberline version using identical data at 390px and 1360px. Include light and dark surfaces, source image and missing-image cases, and a visible urgent item while a different topic is selected.
- [ ] Check whether a reader can identify the current city, one change and its reference, distinguish a sample, and find the urgent item within the product’s eleven-second glance. Then test drag, keyboard, save, edit, return and refresh without a position jump. Record observed errors and preference separately.
- [ ] Review screen density, contrast, type wrapping, image cropping, hierarchy and the distinction between flags and topic colors. Keep the current orbit geometry and logic constant during comparison.

**Exit** — Product owner selects the specimen. If scanning regresses, revise the prototype before converting all controls. Keep defaults untouched.

### 3. Establish one editing path — token maintainers

- [ ] Import Emberline once. Resolve aliases and state inheritance deterministically. Document a disposition for all 98 component entries, including deferred controls. Validate missing aliases, cycles, missing dark roles, incorrect dimensions and illegible foreground/background pairs.
- [ ] Extend [the typed theme model](../packages/tokens/src/types.ts) with separate UI, data and instrument roles. Add `emberline-light` and `emberline-dark` alongside the existing two light and two dark IDs. Preserve legacy values and user selections. Verify all six candidates independently before counting them toward WH-032.
- [ ] Extend [the emitter](../scripts/emit-tokens.mjs) and token-name manifest. Generate product CSS, the builder-readable token reference and a minimal standalone alpha CSS/JS subset. Resolve canvas colors from those generated roles when the mode changes. Keep literal color definitions in the approved source and generated artifacts only.
- [ ] Generate a marked token reference within section 2 of root DESIGN.md. Preserve the authored body outside that block byte-for-byte. Reject manual edits to the generated reference and verify that a second run produces no diff.
- [ ] Extend checks to alpha CSS, canvas JS, inline markup and unknown role names, with failing test fixtures. Protect generated files through exact output checks. Narrow or remove the alpha exclusion only when replacement coverage is active. Preserve the other scan roots and the existing palette ratchet.

**Exit** — Current theme outputs remain stable, the two additions pass review, and a deliberate stray hex in alpha JS or a stale generated reference fails CI. Avoid resetting the palette baseline to silence a failure.

### 4. Migrate the surfaces — web and visualization maintainers

- [ ] Start with [ThemeProvider](../apps/web/src/theme/ThemeProvider.tsx), the token sheet, gallery and inspector. Preserve valid query override, stored `wh-theme` and fallback order. Verify existing stored themes, invalid values and first paint. Map every UI use of the historical accent to its intended role.
- [ ] Adopt Emberline controls and state behavior in search, navigation, settings, forms, feedback and dialogs. Test primary, secondary and destructive actions in hover, active, focus-visible, disabled, loading and error states. Test dialog focus trap, dismissal, validation, focus return and persistent errors.
- [ ] Migrate [alpha](../apps/web/public/alpha/) in order — shell and reader, interest controls, globe and forecast, expanded reading. Resolve dark and light regions independently. Preserve offline operation, URL filtering, escaped publisher strings, real source attribution, stale/error retry and labeled sample data. Keep the runtime free of form or token package imports.
- [ ] Update [packaging](../scripts/package-web-alpha.mjs) to inline generated artifacts and the chosen licensed font files. Confirm any 500 and 700 weights are actually available or deliberately mapped to the available 400/600 faces. Verify both HTML exports with networking disabled.

**Exit** — Both surfaces use the approved values and interaction rules. No change to feed ranking, destinations, saved content, onboarding or navigation contracts.

### 5. Publish and switch defaults — documentation, QA and release owners

- [ ] Merge the nine-section canonical root guide. Replace the three former docs paths with short, non-normative links to precise sections and the historical record. Keep links usable during migration. Update README, CONTRIBUTING, CLAUDE.md, relevant PRD/visual-spec references, code comments, agent guidance and active planning checks. Leave historical decisions and completed plans intact with supersession links.
- [ ] Update the [matrix policy](forms-matrix-policy.md), gallery visual and accessibility tests, and sentinel visual and accessibility tests. They currently pin four theme IDs. Six themes imply 300 core gallery images, 24 extra state images, 18 color-vision images and one motion reference, **343 gallery baselines versus 229 today** under the same policy. Count Orbit and shell tests separately. Review image differences before accepting snapshots.
- [ ] Test 320, 390, 760/761, 1024, 1099/1100, 1280 and 1536px widths, 200% zoom, forced colors and reduced motion. Confirm no page overflow, clipped signs or hidden comparators. Run keyboard and screen-reader checks and mouse/touch rotation. Test a refresh during drag, during editing and during reading. Check the absence of continuous motion.
- [ ] Run the commands below in a clean checkout with writable build output. Add a CI check for broken design anchors, duplicate normative tables and generated drift. Verify the intended AI builder can read the guide using a fresh session with only the canonical file. Compare its result to the approved specimen.
- [ ] Switch defaults after acceptance. Announce a single editing path to maintainers in the repository. Future changes to visual behavior update the canonical rule, corresponding implementation and test in one review.

**Exit** — One authoritative design guide, one value editor, no unresolved scope contradictions, reviewed snapshots, and working product, web demo and offline demo. Release owner records the approved revision.

## Verification and recovery

Run the project’s existing checks in order. Run `pnpm tokens:emit` during development to review intentional changes before the clean verification run.

```sh
pnpm typecheck
pnpm tokens:check
pnpm validate:palette
pnpm boundaries
pnpm test
pnpm --filter @widgethub/web build
pnpm test:forms
pnpm test:a11y
node scripts/package-web-alpha.mjs
node scripts/check-mobile-alpha.mjs
git diff --check
```

Capture alpha screenshots against frozen responses for repeatability and run a separate live smoke check for attribution, age and failure behavior. Do not use volatile publisher images as pixel baselines.

**Recovery.** Keep the old theme IDs, prior packaged HTML and the previous default selection through rollout. On a contrast, focus, offline or readability regression, restore the previous default and standalone bundle, preserve saved settings and roll back the affected change. Re-run the failed scenario and the old-theme matrix. Do not bypass a validator to release a theme.
