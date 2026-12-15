# WidgetHub market leadership plan

**15 December 2026 · Strategy proposal for product, design, engineering and research · M0 through M5**

[Evidence and Sentient OS source review](../.planning/research/SENTIENT-OS.md) · [Synthetic acceptance cases](../.planning/research/ORIENTATION-CASES.json) · [Product requirements](WidgetHub-PRD.md) · [Web alpha scope](../.planning/REQUIREMENTS.md) · [Delivery roadmap](../.planning/ROADMAP.md)

## The decision

Start with U.S. adults ages 18–24 who save creator posts across Instagram, TikTok or YouTube and reopen several apps to check what happened. Let them turn a saved post into a specific question, choose who can answer it, and decide when the answer deserves their attention.

> **Follow the next Fed decision for my economics club.**\
> Put the official statement and one explainer in my evening digest. Alert me if the organizer changes today’s meeting time. End this watch after the meeting and any selected contract settles.

In this example, a saved Reel identifies an interest. The Fed can confirm publication, the organizer can confirm a reschedule, and a specific market venue can confirm settlement. Reposts add context at the reader’s request. Each fact gets one place on the board with its source and time. The same design works for a musician’s tutorial, a wallet release or a fee change for one share class.

**First pilot decision.** Test whether participants receive at least 50% fewer unwanted interruptions per person-week, see at least 90% of independently identified must-see events by their deadlines, and rate at least 80% of delivered alerts worthwhile. Preserve the wider eleven-second orientation goal and the calendar/daylight journey as engineering and usability benchmarks. [Audience, source evidence and worked examples](Young-Adult-Interest-Alerts.md)

### Authorize these bets in order

1. **Before the first personal history is stored**, settle event identity, revisions, completeness, provenance and deletion. Prove that the first browser connectors can actually read current data under production conditions. These are the least reversible decisions.
2. **Before expanding the catalog**, ship one complete journey from live input to a correct, understandable change, its explanation, a safe handoff and its retirement. Keep a fixed-layout version as a control. Learn whether the interpretation helps and whether movement adds value independently.
3. **Before scaling distribution**, measure avoided checking, consequential misses and false assurance against the best available alternatives. A short session is useful only if the person found the right answer. Disclose the failures.
4. **After proving the default**, carry the same reasoning to desktop and mobile, then let authors contribute new comparisons under the same tests. Sell the convenience of operating the service. Keep the local product, accessibility, control of data and the self-hosted build credible on their own.

**Do not expand v1 into a general agent, a recorder, a searchable dossier of other people or a new client for each app.** Let a specialist perform the work. WidgetHub should be where a person first notices a decision, understands it and can later see whether anything actually changed.

### Reading paths

| If you own… | Start here |
|---|---|
| Strategy and scope | [Product position](#1-product-position), [Sentient decisions](#2-what-to-adopt-from-sentient-os), [Economics](#8-distribution-and-economics) |
| User experience | [The first journey](#3-the-first-journey), [Catalog](#4-what-to-build-next) |
| Architecture and delivery | [Design contracts](#5-design-contracts), [Delivery](#6-delivery-plan), [First ten days](#9-decisions-and-first-ten-working-days) |
| Evidence and release decisions | [Comparative trials](#7-how-to-prove-leadership), [Research record](../.planning/research/SENTIENT-OS.md), [Cases](../.planning/research/ORIENTATION-CASES.json) |

## 1. Product position

### What already matters here

The [project brief](../.planning/PROJECT.md), [PRD §§1–5](WidgetHub-PRD.md#1-executive-summary), [visual specification](WidgetHub-Visual-Spec.html), [engine](ENGINE.md) and [accepted architecture decisions](adr/README.md) describe a personal instrument. Time, Money, Health, Work, Home, World, Growth and People are different views of one day. The organizing principle is **state relative to a person’s ordinary day or chosen goal**. A familiar card with a changed implication should beat a fresh headline. Something quiet stays findable. Every number needs a comparison.

The actual starting point is early foundation work. The web app I exercised presents the Lumen token reference. The engine, live personal board and user outcomes remain to be demonstrated. [The implementation check](../.planning/research/SENTIENT-OS.md#implementation-snapshot) separates working code, intermediate failures and intended behavior. **GSD v1 is M0 + M1, the web alpha. Product v1.0 GA is M3.** This plan proposes additions and resolves ambiguities for review. It changes no accepted ADR, release gate, milestone status or staffing commitment.

### Who should switch first

Recruit media-first adults, finance-curious adults and experienced economic-event followers within the 18–24 pilot. Include people without investments, multiple levels of technical fluency and assistive-technology users. Test demand for event contracts separately. The five archetypes below still guide broad product validation.

| PRD archetype | Reason to keep WidgetHub after a month | How it could lose |
|---|---|---|
| **Orienteer**, primary | One look before a commitment or after a break replaces opening several apps. No grid setup. | A calendar shortcut is quicker, or the reader still has to double-check everything. |
| **Tracker** | A target has a pace, a comparable history and an honest explanation for missing days. | A single-domain tracker gives a more useful measure with less setup. |
| **Operator** | A blocked release or failed device earns attention once, then clears with evidence. | A fixed dashboard or a specialist pager is steadier or more reliable. |
| **Curator** | An attractive, legible, steady display and a preview of a safely shareable layout. | Automatic movement defeats spatial memory, or sharing reveals real data. |
| **Carer** | The account holder sees their own commitments on an authorized shared calendar in plain, large type. | The product requires monitoring another person, or shared-device privacy is unclear. |

Lead acquisition with an explicit watch that saves the person a repeat check. Keep the other four in testing so that improvements for a frequent desk user never silently make the board harder for someone else. A first screen that requires building a dashboard, granting broad permissions or learning prompting fails this strategy.

### Where to win and where to integrate

[Google’s Gemini agent](https://blog.google/innovation-and-ai/products/gemini-app/new-gemini-agent/) already describes proactive priorities and conflicts. [Samsung Now Brief](https://www.samsung.com/ca/support/mobile-devices/how-to-set-up-and-use-now-brief-on-your-samsung-galaxy-device/) has a native multi-topic surface. [DayDash](https://daydash.io/) and [Compass](https://github.com/sandgraal/compass) compete on personal aggregation. [Sentient](https://sentient-os.ai/) can take work further into apps. **“A private dashboard with a morning summary” is too easy to substitute.**

| Alternative in the user’s day | Win this specific comparison | Preserve the alternative’s advantage |
|---|---|---|
| Native cards, watch stacks, notification center | A mixed-provider change is understood correctly before searching, with clear source age on each screen. | Launch from existing widgets and shortcuts. Respect OS refresh and lock limits. |
| Assistants and personal memory systems | The right question is answered before prompting, with a checkable calculation and a visible correction when facts change. | Hand off to the source or a user-selected tool. Keep long-form research, drafting and execution there. |
| Fixed dashboards, self-hosted boards, personal archives | Less setup and upkeep for an equally legible, portable board. Recover any critical change hidden by ranking. | Offer stable positions and explicit control. Keep exports useful outside WidgetHub. |
| Planners, finance apps, trackers, household coordinators | Reveal a consequence that crosses two permitted sources or a personal goal faster than checking both. | Give the specialist credit and the next click. Deep scheduling, payment, coaching and shared administration stay in that app. |

The [competitive research matrix](../.planning/research/SENTIENT-OS.md#competitive-tests) names the products, evidence and fair tests. No universal superiority is established. Build a recurring way to find where WidgetHub earns the first glance and where it should step aside.

## 2. What to adopt from Sentient OS

The [source review](../.planning/research/SENTIENT-OS.md#inside-sentient-os) follows the macOS code at [8d1dfb6](https://github.com/Sentient-OS-Labs/sentient-os/commit/8d1dfb6b664eac9c4db064b65b48344569a86e01). The public [3.2.9 release](https://github.com/Sentient-OS-Labs/sentient-os/releases/tag/3.2.9) is a separate observation. I could not establish binary parity or measure the installed products. The following are design transfers and measurable targets, with no assumption of a defect or missing feature in a competitor.

**Shared goals** include reducing repeated context gathering, getting ahead of a request, fitting into existing tools, keeping personal history useful over time and making AI optional where practical. The difference in purpose drives most of the design. Sentient prepares context **for work an agent may perform**. WidgetHub should prepare context **for a decision a person may finish in seconds**, including deciding to do nothing.

| Sentient mechanism and source | WidgetHub decision | How to exceed the underlying goal |
|---|---|---|
| [Home before full personal analysis](../.planning/research/SENTIENT-OS.md#1-separate-first-use-from-personal-analysis) | Adopt staged readiness. Give useful state with no account, then one suggested source. | Track the first independently correct answer before login and the first correct personal answer separately. Never count a connected badge as value. |
| [Source selection and local triage](../.planning/research/SENTIENT-OS.md#2-read-the-right-source-for-the-right-purpose) | Verify identity, scope and interval. Reject extraneous fields at ingestion. | Every answer shows which sources participated, which were missing and what would change it. A denied permission cannot break the rest of the board. |
| [Backfill, cursors and calendar rereads](../.planning/research/SENTIENT-OS.md#4-keep-progress-separate-from-the-material-it-processes) | Keep revisions and explicit read coverage. Commit accepted input with its checkpoint. | Recover from interruption, distinguish cancellations from missing rows, and prove replay after a correction. Zero false “you’re free” answers on incomplete fixtures. |
| [Editable knowledge and staged publication](../.planning/research/SENTIENT-OS.md#6-publish-a-coherent-version-and-protect-user-edits) | Make rules, source associations, comparators and evidence inspectable. Preserve manual decisions during rebuild. | A correction can be scoped to this instance, series or default. Explain its effect. Export a portable account of the user’s choices and delete its evidence on demand. |
| [Shortlist and independent verification](../.planning/research/SENTIENT-OS.md#7-detect-verify-prepare-then-wait) | Validate proposed changes against the latest usable evidence before ranking or delivery. Keep the list short. | Distinguish a fact, a calculation, a forecast and a gap without an LLM. Test whether the reader catches a wrong answer. A quiet day requires zero suggestions. |
| [Review, snapshot and handoff](../.planning/research/SENTIENT-OS.md#8-freeze-the-handoff-and-track-its-outcome) | Bind a local command or source link to precisely the item shown, recheck on press and handle failure. | Track opening, user acknowledgment, verification and expiry separately. A withdrawn, outdated or mismatched item cannot start an old action. |
| [Idle work and recovery](../.planning/research/SENTIENT-OS.md#9-make-preparation-resumable-and-visible) | Give visible work priority. Make imports resumable, freshness visible and costs bounded. | Show actual age on every surface. Measure time to a correct answer on a cold start, offline and on the slowest supported device. |
| [Agent Watch](../.planning/research/SENTIENT-OS.md#10-put-progress-in-the-same-category-as-deadlines) | Extend **Needs you** to include owner-authorized machine work, starting with CI and review status. | Distinguish a reported success from independent evidence. Bundle repeated status changes and clear a request only on the right run. Never grant approval authority through a status feed. |
| [Model choices and knowledge sharing](../.planning/research/SENTIENT-OS.md#11-let-people-inspect-what-each-feature-shares) | Keep explicit permissions for narration, transfer, sync, telemetry and research. | Run the same core test suite with every optional network feature disabled. Show the actual proposed outbound fields. No remote personal-memory mirror. |

**Leave to Sentient and other specialists** the second cursor, app-driving agent, writing-style learning, message drafting, broad file or screen indexing, unrestricted tools and autonomous task completion. Each increases exposure or distracts from the first-glance test. Learn the process from public evidence, implement independently and keep [license and provenance review](../.planning/research/SENTIENT-OS.md#what-people-asked-for-or-reported) separate from product design.

## 3. The first journey

### The first watch

Paste a link or type a question. Choose the exact source, subject and qualifying event. Preview an inclusion, an exclusion and a near miss, then choose board, digest or an eligible time-sensitive alert. Set an expiry and quiet hours. Begin with a selected creator release or organizer change that has a verified source. An unsupported link can still serve as a bookmark with manual checking. The user can inspect coverage, revoke access or change a single rule without changing other watches.

For a saved Instagram or TikTok clip, a person can nominate a separate publisher to verify the claim. Treat creator commentary, a venue quote, an official event and a settlement as four distinct facts. Group duplicate material within the covered sources. The detailed [young adult pilot](Young-Adult-Interest-Alerts.md) specifies data access and example journeys.

### Shared board onboarding and calendar benchmark

1. **Start with life areas.** Allow three or more, generate a populated board, offer one skippable connector and ask when to speak up. Keep the three PRD presets. No alert can fire before selection. Never request notification permission merely to finish onboarding. Target the [100-second design path](WidgetHub-PRD.md#121-the-120-second-path) with p50 under 120 seconds.
2. **Make the first read real.** With no connection, show local date, time and public information where permitted. Ask for a coarse place only when it unlocks a chosen feature. Without a location, do not pretend a device time zone identifies one. If offline, offer a local focus target or a manually entered commitment with a visible comparator. Label any example as a demo and exclude it from activation.
3. **Offer a specific improvement.** “Choose a calendar to see which gaps still fit your plans.” Explain what comes in, where it stays, what history is needed and how to remove it. Select calendar, place and a single outdoor event or series explicitly. Avoid scanning titles to infer activity, relationships or location.
4. **Answer in the existing board.** Annotate **Next up** using its horizon strip. Keep the end, sunset and difference available as text and a table. Do not create a second home, assistant inbox, tenth form or extra hero. Test this against the same board showing separate Calendar and Daylight widgets.
5. **Let the person correct it.** Offer “Different place”, “Only this event”, “Stop comparing these” and undo. Separate “wrong source” from “true but unimportant” and “already handled”. Only the relevance judgment should teach the ranking preference. Show the next affected example before a series-wide change.
6. **Earn the next return.** At ≥45 minutes away, show the [diff ribbon](WidgetHub-PRD.md#96-s5--the-diff-ribbon) with up to three changes and a remainder count. Group by real-world occurrence. Reopen with D. Dismissal marks that interval seen. Opening a source, acknowledging an alert and resolving an event are separate actions.

### The same event under different evidence

All times here are synthetic local times on one day. The selected place has a calculated sunset of 16:55. A 16:00–16:30 walk becomes 16:40–17:10. The signed margin is sunset minus end, moving from **+25 to −15 minutes**. The start shifted by 40 minutes. The new interval spans sunset by 15 minutes. This says nothing about darkness, weather safety or what the person should do.

| Input at display or press | What the person sees | System behavior |
|---|---|---|
| Complete, current revision and explicit association | “Walk now ends 15 min after sunset.” Why shows both versions, time zone, place and calculation. | Eligible for the regular score. At most T2. Display a safe provider link only if verified, otherwise show local event details. |
| Same item returned twice | Same answer and age of the last successful check | One effective change. No duplicate novelty, ribbon line or alert. |
| Reliable correction back to 16:30 before opening | “Updated again. Now ends 25 min before sunset.” | Invalidate the old handoff, refresh in place, require a new press. Remove the obsolete warning everywhere under local control. |
| A partial read omits the item | “Calendar check incomplete. Last checked at …” | No inferred cancellation, free-time claim or new consequence. Preserve eligible last-known information with its age. |
| Only a weather forecast has expired | The sunset calculation still stands. Old forecast carries an age label or disappears at expiry. | No rain claim. A failed optional input cannot erase independent facts. |
| Explicit cancellation of this occurrence | “Walk canceled.” | Remove its consequence and disable the stale action. Keep the recurring series intact. |
| Full quiet interval | “No changes in Work calendar since 2 pm.” | Exactly one useful, ordinary hero. No fabricated surprise, action or push. State the covered scope. |
| Permission withdrawn or local history lost | A specific disconnected or missing-history state, with a way to start again | Remove withdrawn evidence and derivatives. Never claim continuity across a lost interval. |

The [45 synthetic cases](../.planning/research/ORIENTATION-CASES.json) are a starting contract for product, connector and UI tests. They also give researchers examples for preparing equivalent scenarios. They contain no real user data and do not demonstrate a working engine.

**The return after a month matters too.** If a source stopped during a break, show which days are covered, pause a broken comparison and offer to resume, backfill or start a new comparison period. Preserve the older history within its retention rules. Test time to a correct answer after this gap alongside the daily return. [Research on interrupted self-tracking and spatial memory](../.planning/research/SENTIENT-OS.md#what-the-research-can-and-cannot-justify) motivates both the return test and a practiced fixed-board control.

### One language across surfaces

- **Why has two answers.** “Why is this true?” shows the two revisions, arithmetic, provenance, age, scope and uncertainty. “Why is this here?” names the three dominant score contributions, binding user controls and any deferred move. Use the same computation as the board. Hold `?`, latch with `W` where exposed, or reach a persistent button by touch, keyboard or screen reader.
- **The Glance** shows the same concise fact and a route to its evidence. Desktop must meet the R1 hotkey target under 180 ms. A locked or shared screen defaults to a redacted summary. A suspended mobile widget displays time of check and a route to refresh. Two devices may honestly differ if one has older inputs.
- **Chronoscope** replays retained state by observation time, offline, from up to 90 days back to 14 days ahead within permissions, plan and retention. Compare before and after. Mark “not recorded” or “no forecast” when appropriate. Keep an explanation of when a correction arrived separate from historical state. Never fire alerts while scrubbing.
- **Lens** narrows the board to a declared dimension such as this calendar or project, at most two levels. Show how many widgets do not apply. Clear with Esc. No guessed relation, named-person search or inference about another person. Association does not establish a cause.
- **Controls** stay progressive from Simple through Tuned, Studio and Developer. Offer ordinary words and deterministic presets for every essential outcome with AI off. Keep explicit pin, mute, snooze, shelf, still-layout and undo above personalization. Every action has command-palette and non-keyboard access. Reflows preserve focus and have a 30-second undo plus layout history.

## 4. What to build next

### A defensible first 20

This is a proposed selection for [WDG-01–04](../.planning/REQUIREMENTS.md), with dependencies made explicit. Twenty useful widgets can come from six areas without waiting for a mail relay or bank approval. A variant, size, theme, annotation or template never counts as another widget. The initial board shows a relevant subset. A “new” row needs product approval beyond the [candidate list](WidgetHub-PRD.md#102-launch-catalog-first-party-v10-ga). A missing entitlement, parser, comparator or license blocks that row.

| # | Widget and area | Input and comparison | Form and condition for usefulness |
|---|---|---|---|
| 1 | Next up · Time | Selected ICS occurrence vs now, optionally compare end with local sunset | Horizon strip. Distinguish schedule from actual attendance. |
| 2 | Day shape · Time | Union of occupied intervals in selected calendars vs eight comparable weeks | Horizon strip. Deduplicate shared events. Mark gaps in coverage. |
| 3 | Focus runway · Time | Longest remaining free block in user hours vs median or chosen minimum | Stat tile. No “free” assertion until all selected blocking calendars cover the interval. |
| 4 | Meeting load · Time | Non-overlapping busy time on meeting calendars vs weekly cap | Bullet. Let the user define the calendars and availability rules. |
| 5 | Daylight remaining · Time | Remaining vs total daylight for chosen date and place | Arc meter. Handle polar day, night and unknown place explicitly. |
| 6 | Weather now · World | Permitted observation or model output vs local normal or user-set range | Stat tile. State forecast or estimate status. Require a defensible comparator. |
| 7 | Rain horizon · World | Forecast onset relative to now and selected window | Horizon strip. No extrapolation past coverage. |
| 8 | Air & pollen · World | Licensed local forecast vs personal threshold | Bullet. State pollutant, scale, coverage and units. No health advice. |
| 9 | Selected updates · World, new | Explicit question, selected verifying source and event type vs last seen | Status list. One entry per verified change. Show exclusions, expiry, digest time and coverage. |
| 10 | Wallet watch · Money | User’s watch-only balance vs own 90-day history | Sparkline with band. No seed phrase, signing or third-party monitoring. |
| 11 | Holdings allocation · Money | Read-only holdings vs own target mix, one valuation time and currency | Flow. No suggestion to trade. Suppress totals with missing prices. |
| 12 | Unusual volatility · Money | Observed movement vs own 60-day distribution | Baseline band. Label insufficient history and honor price expiry. |
| 13 | Habit streak-free · Growth | Local completion entries vs eight-week rate | Heat grid. Distinguish missing entries from misses. |
| 14 | Reading pace · Growth | Locally logged pages this week vs chosen target and elapsed week | Bullet. Count measured progress, never time a browser tab was open. |
| 15 | Practice minutes · Growth | Entered minutes vs comparable weeks and chosen target | Baseline band. Keep planned minutes separate from completed minutes. |
| 16 | Course progress · Growth | Entered completed units vs pace to chosen due date | Bullet. Require a denominator and start date. |
| 17 | Time in selected media · Growth, new | Approved local export events vs a comparable covered period or personal limit | Stat tile. Use event count instead of time if duration is absent, rename accordingly, or omit. No invented viewing duration. |
| 18 | Deploy horizon · Work | Owner-selected calendar window or manual date vs time remaining | Horizon strip. Show the scheduled window only, never claim release success from a clock. |
| 19 | Shared calendar · People | Authorized household events vs own commitments and available buffer | Horizon strip. Display the user’s conflicts without profiling anyone else. |
| 20 | Birthdays & dates · People | User-entered or explicitly selected date calendar vs days remaining | Horizon strip. Avoid contact ingestion or discovery of identities. |

**Dependencies to approve.** A small local entry/edit flow for dates, goals and progress should reuse manual signal ingestion. A file importer by itself cannot supply those entries. Rows 8, 11 and 17 deserve early feasibility tests. For row 8 verify separate air-quality coverage and rights. For row 11 prove the permitted read-only connection or retain the gate as blocked. For row 17 prove the export’s units and completeness. If a discretionary row fails, review a local **Savings goal** against user-entered pace or a **Bills ahead** comparison against a user-entered due date and available amount. Do not substitute around required A1 widgets or count mock data toward exit.

### Grow by useful combinations

Ship one additional comparison only when people can name the decision it changes. Start deterministic and specific. Each inherits the most restrictive permissions, retention and export rules of all inputs.

| Priority | Combination and question | Computation and failure behavior | Evidence to continue |
|---|---|---|---|
| M0–M1 | Calendar × daylight. Does the changed window cross sunset? | Match selected occurrence, zone, place and day. Compute a signed difference. Remove it on correction or loss of permission. | Faster correct answer than two separate cards, no extra interruptions. |
| M1 | Calendar × focus target. Does a planned 45-minute block still fit? | Merge busy intervals within chosen hours. A 60-minute gap becoming 30 leaves a 15-minute shortfall. Missing calendar means unknown. | Fewer mistaken commitments and fewer calendar checks than a fixed agenda. |
| M1 | Goal × elapsed time. Am I on pace? | Compare actual units with the user’s chosen pace curve. State the denominator, pause on unrecorded days. | Better comprehension and voluntary reuse across four weeks. |
| M2–M3 | Review queue × deploy window. Is a decision actually waiting for me? | Match explicit repository, release and requested reviewer. Require a current request on the current revision. Collapse routine updates. | Fewer missed requests at equal or lower false interruptions. |
| M3 | Departure × local transit. Can I still use the selected departure? | Compare a selected departure and supplied walk time against the event. Label schedule vs live status. No guessed address or travel certainty. | Faster correct choice than timetable plus calendar. Stale transit never presented as live. |
| M3 | Due dates × cleared activity. Is this expected item accounted for? | Only a verified source identifier or user confirmation can close it. An equal amount alone is ambiguous. Use integer minor units. | Lower duplicate checks without false settlement claims. No payments, forecasts about solvency or advice. |
| M3 | Local activity × personal goal. What changed against my own week? | Device-only comparable periods, explicit gaps, descriptive language. Keep personal health and derived details off all external paths. | Comprehension without unwarranted conclusions or data egress. |
| M4 pilot | Delegated work × explicit user request. Which job needs input? | An owner-authorized producer supplies run ID, state, timestamp, expiry and a proof link. Show “reported complete” until evidence supports the stronger claim. | Users catch failed or waiting work sooner than scanning agent windows. No prompts, employee logs or approval execution. |

**Portfolio rule.** Prioritize by frequency of a real decision × consequence of missing it × observed improvement in correct answers, then look at source reliability, burden of setup, accessibility, ongoing support and variable cost. Keep each factor visible. Never let an aggregate score overrule a consent, safety or rights failure. Compare the next connector with improving the weakest existing one. Retire persistently misleading interpretations, preserve data portability and tell users what changed.

### Three ways to go beyond a prepared answer

**1. Explain an omission.** In M1 research, let someone point to an existing shelf item and ask “Why didn’t I see this?” Show whether the relevant source was unavailable, a rule had no qualifying evidence, a comparison was provisional, the user had snoozed it, a quiet-hours rule applied or a stronger item won. Reconstruct from local, permission-valid evidence. If the record was deleted or the source never connected, say what is unknown. Preview one change against the person’s last seven covered days before applying it, including how many more times it would have interrupted them. Test whether this reduces repeated misses without inflating alerts.

**2. Let the user try one change safely.** After M2’s offline replay works, test a clearly labeled, temporary comparison. “If I take the 10:30–11:00 meeting, will I still have a 45-minute block?” Use the stated interval and covered calendars. Show exactly which seven-day goals or same-day gaps would change, leave unrelated widgets alone, and discard on exit. No new signals, calendar writes, AI predictions, alert changes or learned preferences. Keep hypothetical state visibly separate from Chronoscope’s recorded and forecast values. Continue only if people distinguish the two reliably and decide faster than in their planner.

**3. Make a useful interpretation portable.** At M4 let someone share a small declarative widget template with its input requirements, comparator, plain-language explanation, example, counterexample and deletion test. A recipient maps their own permitted sources and can see the example before connecting anything. Never ship personal thresholds, identifiers or activity in a public template. Publish pass rates on the shared fixtures and support status beside the install count. The valuable asset is a growing library of tested questions people can reuse across providers.

These proposals extend [the composite ideas in PRD §10.3](WidgetHub-PRD.md#103-composite--derived-widgets). Start with visible contributing facts for Day risk and Trip readiness. An opaque daily risk number, a judgment about affordability or a recovery recommendation would exceed the evidence. A useful comparison can show the relevant quantities and their limits without issuing a verdict.

## 5. Design contracts

### 5.1 Keep one source of truth

Keep [the existing topology](ARCHITECTURE.md) and [six-stage engine](ENGINE.md). Add enough information to reconstruct and test the meaning of a change. No parallel knowledge base, new server, vector database or language model is needed for this design.

| Layer | Owns | Must never do |
|---|---|---|
| Client transport | User grant, authenticated account check, permitted read scope, retry, cancellation, local scheduling, conditional requests | Treat a login, HTTP 200 or an empty page as sufficient evidence of coverage |
| `packages/connectors` | Pure normalizers, units, time zone, revision identity, explicit removals, accepted and rejected counts | Fetch independently, introduce credential fields into signals or guess what skipped items meant |
| `packages/store` | Immutable observations, transactional commits, recovery, indexes, retention, purge, independent backfill and live checkpoints | Overwrite a fact to handle a retry or make a checkpoint the only record of something a calculation needs |
| `packages/core` | Pure derivation, comparison, evidence checks, eligibility, rules, score, damping, solve and explanation data | Read I/O, import runtime dependencies, call models, read an ambient clock or create a second discretionary priority score |
| `packages/forms`, tokens, UI and clients | One view of the same selected facts, source state, time, controls, redaction and accessible twin | Recalculate a different truth per surface or let an untrusted string become an instruction |
| `packages/testkit` | Dated replay inputs, fixed clocks and entropy, expected outcomes, competitor-control layouts and failure fixtures | Treat a simulated verdict as user research |

### 5.2 Resolve identity before Phase 2 locks the schema

**Proposed ADR.** Preserve [the Signal envelope](WidgetHub-PRD.md#63-the-signal-envelope-normative) with a versioned amendment for mutable sources. The [SQLite experiment](../.planning/research/SENTIENT-OS.md#why-event-revisions-must-be-decided-in-phase-2) showed that using one stable upstream ID for both retries and edits silently loses an edit with ignore-on-conflict. Use separate concepts.

| Concept | Rule |
|---|---|
| Source scope | Include local source, verified account or calendar, stream and a permission generation. Revoke or narrow a grant and invalidate in-flight work from the preceding generation. |
| Logical item | Preserve an opaque source-scoped key in typed provenance. For recurring ICS use UID plus the original occurrence identifier under the correct zone rules. A moved start does not create a different occurrence. Keep high-cardinality IDs out of low-cardinality dimensions. |
| Observation version | Use a reliable immutable provider revision where possible. Define `provenance.upstreamId` for mutable providers as an unambiguous item-plus-revision key to fit the existing index. Keep provider ordering, cancellation and effective interval explicit. Validate version collisions. |
| Providers with weak revisions | Canonicalize the permitted payload. Within an authoritative ordered read compare with the latest accepted version for that item. Repeated A is a no-op. A → B → A is three observations. Use a transactional change sequence and a stable replay identity for that accepted read. A global content hash alone loses the return to A. If order cannot be proven, reconcile or withhold the claim. |
| Coverage | Represent scope, time bounds, zone, source version where available, gaps, explicit tombstones and material membership changes as typed, versioned observations when they affect derived truth. Keep successful polling times, cursors, continuation tokens, retries and errors as operational metadata. A repeated identical window adds zero signals. |
| Time | Keep `observedAt` for when the fact applies, `ingestedAt` for when the device learned it, interval bounds for the scheduled occurrence, and issue time for a forecast or revision. Do not sort revisions by the moved appointment’s start. Document time semantics per stream. |

Use [RFC 5545 recurrence identity](https://www.rfc-editor.org/rfc/rfc5545.html#section-3.8.4.4) as a starting point. Test instance overrides, series edits, time-zone shifts, daylight saving transitions, all-day exclusive ends, transparent/free events, bounded expansion, clock skew and reused sequence values. For high-volume sources use the narrowest stable item identity available. Never store secret subscription URLs as source IDs.

**Atomic ingest and publication**

1. A single owner per source and scope captures a read with its current permission generation, coverage and source revision. Maintain independent high and low boundaries for live updates and historical import. Foreground reads take precedence.
2. Normalize in bounded chunks. Failures are typed. Commit accepted rows, material coverage changes and the corresponding progress together. Advance only over proved ranges, preserve holes and cap retries. A read that fails halfway cannot replace a complete window with “nothing here”.
3. Treat explicit cancellation as evidence for that item. A trusted complete replacement for a particular window can remove membership in that window. It cannot prove global cancellation. A partial read can prove included independent facts but cannot support a negative claim based on absence.
4. Derive effective items and recompute only affected intervals, invalidating downstream baselines, ribbons, pending actions, alerts, cached views and narration as needed. Build from one captured set of input, rule and user-preference versions. Check versions again before publication. Discard superseded work and retry against the new state.
5. Publish one coherent snapshot per device. Revalidate permission, age and input versions at render, before delivery and on any handoff. Allow an immediate correction without moving the card under someone’s pointer. During recovery expose the last usable state with age and limitation, or a gap.
6. Rebuild metric samples and baselines byte-for-byte from retained signals under the same versioned definitions. Test a crash at each boundary, repeated reads in a different order, stale responses arriving last, two tabs, storage pressure, migration rollback and revoked access during a retry. A restore must honor deletions made since the backup.

**Retention decision.** [PRD §13.8](WidgetHub-PRD.md#138-data-retention--garbage-collection) keeps high-frequency raw samples for 35 days, slow signals for 400 and text by default for seven. Indefinite metrics cannot be exactly rebuilt from deleted inputs. Propose canonical hourly rollup signals with the original scope, precision, coverage, retention and lineage where allowed. Keep them disjoint from raw inputs used for the same period. Prove the statistic is reproducible at the declared resolution, including median and dispersion. A mean of means cannot recover a median. Otherwise shorten the comparable history and label the gap. Hard provider expiry and disconnect take precedence over all caches and rollups.

### 5.3 Check the interpretation before ranking it

A proposed **derived condition** is a short-lived result in the existing derive/rules stages. It has a stable rule and subject, versioned inputs, event window and zone, actual value, comparator, signed difference and unit, evidence references, known gaps, validity limit, permitted surfaces, explanation key and an optional allowed action. It is reproducible. Persist user decisions separately. Do not append the same derived conclusion as fresh input on every tick.

| Check | Pass | On failure |
|---|---|---|
| Permission and identity | All required sources, purpose and subject still allowed | Withdraw the condition and prevent a handoff. Purge on revocation. |
| Relevance | Shared dimension or user-approved relation, comparable units, periods and valid intervals | Show independent source facts. Do not merge by similar title, person or amount. |
| Coverage and freshness | The required evidence supports the specific positive or negative claim now | Preserve independently valid facts. Explain the missing interval, source or reason. |
| Comparison | Observed, scheduled, estimated and forecast values distinct. A personal baseline has enough matching observations. | Show a user target or a labeled provisional comparison. Do not invent a normal range. |
| Material change | A defined threshold crosses or the decision changes | Update the existing value quietly. Never promote a polling event or repeated import as news. |
| Handoff | The exact version, account, destination and permission still match at press | Stop and refresh. A different account or action requires a new choice. Disable unsafe, expired and unauthorized links. |

The board, ribbon, alert, Brief and OS snapshot all reference the same conclusion. Suppress lower-value duplicates without hiding the underlying widgets. A new truth can retire an old consequence. A changed optional source invalidates only the claims that depend on it.

### 5.4 Keep attention scarce

**Ranking.** Start with the published model in [ENGINE.md](ENGINE.md). For full history use `clamp01(.30D + .26H + .14A + .10V + .12F + .08N − .18Q)`. D is deviation, H horizon, A actionability, V volatility, F affinity, N novelty and Q quietude. A deep link earns 0.4 in A, a resolving action 1, neither 0. An annotation cannot create an eighth bonus. Account for clamping, cold-start redistribution, overrides, hysteresis and held placements in the explanation. Break ties deterministically. Inject clock, randomness, profile version, prior layout and interaction state into the worker.

- **Day zero** uses horizon and actionability. Days 1–6 disable deviation and quietude. Days 7–13 allow half the deviation weight only with seven comparable in-segment observations. Restore full eligible weights from day 14. Calendar age alone never validates a baseline. Label every undersampled comparator provisional. Keep the Brief out of the alpha even if data has matured.
- **Anomalies** use the rolling median and median absolute deviation (MAD) for the right cycle. Compare absolute robust z with 2.5 before mapping to 0–1. Specify zero-MAD behavior, measurement resolution, the reference window, exclusion of the current sample and tests for gaps and season changes. Start with no anomaly escalation on a degenerate baseline. The current affinity term is nonnegative, so flooring a negative number alone cannot protect an anomaly. Test against a neutral-affinity comparison and preserve T1+ eligibility across preference histories, subject to explicit user controls.
- **Layout** has exactly one hero, even when the best answer is ordinary. If everything is muted or unavailable, use a neutral status with a visible shelf count and a route to restore sources. Never override a mute to fill space. Keep δ = 0.06, two consecutive qualifying ticks, ≤3 moves per board/hour and ≤1 hero change per 15 minutes. Still mode extends dwell to ten ticks and cuts moves to one/hour. T0 is exempt from ordinary dwell and budgets. Resolve the focus-lock ambiguity by surfacing urgent content immediately in a stable region and delaying geometry changes until idle.
- **Stability** includes pointer, keyboard, open detail and text input, the first 1.5 seconds after foregrounding and 400 ms after scrolling. Re-evaluate queued changes on unlock. Preserve DOM and accessibility order by committed salience. Never capture clicks with a moving control. Narrate the first rearrangement with Why and Keep it still. Respect reduced motion.
- **Alerts** use [the frozen PRD §11 set](WidgetHub-PRD.md#111-the-four-tiers). No new critical category for a clever comparison. T0 ≤2/month. Demote overflow to T1, log and investigate it. T1 ≤3/day and ≤12/week, bundled within 20 minutes, respecting quiet hours. T2 stays on the board and ribbon. T3 is ambient history. No escalation above T2 on provisional evidence or confidence below 0.8. Expired or unusable evidence cannot trigger. Recheck at delivery. Dedupe by condition and occurrence across retries. On a negative worth-it verdict apply the specified one-tier reduction and 14-day rule suppression, with visible control and undo.
- **Follow-through** uses a separate handoff record with a source identity, evidence version, allowed destination, expiration and outcome. Opening the provider only records “opened”. A user can mark the matter handled locally. An independent fresh read can verify a changed source. Failure or cancel preserves the item. Changed facts, elapsed deadlines and removed access respectively obsolete, expire or withdraw it. The product does not send, pay, trade or approve.

**Watch delivery.** Board-only is the default. Offer an in-app scheduled digest and let the person set a tighter cap across their watches. For an adult pilot, financial terms and fresh, licensed quote changes belong in the digest. Reserve T1 for a qualifying personal deadline today. A one-time subscription to a named creator release would extend T2 and needs an explicit PRD decision. Model its enabled and disabled behavior independently, consume one delivery per verified event and reevaluate quiet hours, cancellation and expiry before delivery.

### 5.5 Make the evidence usable by everyone

Ship the nine [Lumen forms](DESIGN_SYSTEM.md) with their existing constraints. Validate comparator, unit, period, scope, summary, table columns, allowed marks and degradation to 2×1 in the manifest. Check four independently validated alpha themes, six at GA. A color distinction must survive loss of color through labels, shape or texture, including the [documented tritanopia exception](adr/README.md). At more than twice expected cadence show relative age and the prescribed reduced emphasis. Keep the age, caveat and recovery controls readable at full contrast. Label estimates and forecasts and use non-color marks. If retention forbids display, remove the value and show the expiry reason.

Exercise [WCAG 2.2 AA](https://www.w3.org/TR/WCAG22/) and [WidgetHub accessibility requirements](ACCESSIBILITY.md) on ordinary, error, quiet, provisional and corrected states. Require keyboard and switch access, an equivalent table, non-drag operation, 200% text and 400% zoom checks, reduced motion, no serious or critical automated violations and manual AT sign-off. Never announce the whole reflow. Rate-limit hero and T1 changes, reserve assertive delivery for T0. Check ninth-grade default copy and seventh-grade alerts and safety text. Test the actual sentence, including the time zone, sign and comparator, with a reader who has never seen the chart.

### 5.6 Make every permission inspectable

Use a single user-facing source list. For each connection show the provider and verified account, fields and scope, the time and interval last read, which answers use it, local retention, any transfer and its destination, plus pause, retry, narrow, export and disconnect. Show “What is this app collecting about me?” without requiring authentication, while hiding personal values. Respect [SAFETY.md](SAFETY.md), [PRIVACY.md](PRIVACY.md) and [SECURITY.md](SECURITY.md). No hidden mode, scraping behind login, contact graph, biometric identification, sensitive-trait inference, family surveillance or social-validation score.

| Boundary | Proposed implementation and release test |
|---|---|
| Device-direct | The provider still receives a request. Show that disclosure, including use of public wallet addresses or approximate place. Exclude secrets, raw URLs, bodies and values from logs, telemetry, crash reports, state links and fixtures. Prove operation with all optional egress refused. |
| Disconnect | Cancel work, invalidate generation and links, revoke upstream where possible, delete local rows and all dependent results immediately. Include indexes, caches, Briefs, pending OS snapshots, research eligibility and restore paths. Recompute unaffected results. Record failures and retry remote revocation. Explain independently saved exports and offline-device limits. |
| Sync and relay, M2 | [ADR-0007 and 0008](adr/README.md) govern Yjs E2EE configuration and the relay. Devices ordinarily fetch their own signals. Sync only approved metadata, use opaque dedupe IDs, never file names, secrets or titles. Treat Briefs, optional delivery to another device and aggregated sensitive content as separate policy decisions. Test recovery, enrollment, revocation, conflict, redelivery and device reconnect. Delete buffered events on delivery and enforce the 72-hour hard limit. |
| Higher-risk domains | Device-only health restrictions follow derivatives, text, caches and combinations. Never send them to the relay, remote model, shared snapshot, telemetry or test corpus. Finance is descriptive and read-only. Mail is approved metadata only. No inference that a message implies obligation. Imports retain only the account holder’s allowed fields. Default exports for sharing to redacted, previewable output. |
| Telemetry and research | Off by default. Daily aggregates, local differential privacy, k ≥50, inspectable last payload and no session replay. Research has independent, compensated, informed, revocable consent. Prefer local replay with only authorized results returned. No silent transfer of histories. Do not promise anonymity for a distinctive personal timeline. |
| SDK, M4 | Use [manifest and sandbox gates](WIDGET_SDK.md). No arbitrary DOM, ambient network, direct storage or credential access. Enforce scoped inputs, comparator, resource limits, accessibility and redaction. Review and sign releases. Require re-consent for broader scope. Revoke a bad version and recover without losing layout. |

### 5.7 Add AI only where it earns its cost

M3 can test [the Brief](WidgetHub-PRD.md#202-the-brief--specification), anomaly wording and natural-language authoring against deterministic templates. Default to a capable local board. Show AI labeling, source facts and an off switch. Separately approve hosted processing, demonstrate the field preview and verify provider retention terms before offering it. Self-hosters can use a local model. Unavailable models never block interaction.

1. Select allowed rounded facts from the top eight widgets, active T0–T2 alerts, next 24 hours and overnight changes. Remove restricted combinations, raw text, private identifiers and URLs. Pass only allowed action references. No tools, network access for the model or writes.
2. Represent each fact as a typed link between subject, value, unit, sign, period, comparison, source, validity and widget. Prefer model selection of approved fact IDs and phrases with deterministic value insertion. A validator that accepts every number anywhere in the input can still swap “15 min” and “40 min” or reverse before and after.
3. Enforce the PRD headline length, 3–5 short cited sentences, ≤140 characters each, zero to three existing actions, plain tone and no new numerals, explanations of cause, predictions or advice. Reject invalid output, retry once then omit it. With too few facts, leave the ordinary board. Revalidate cached text before showing it.
4. Generate declarative configuration only for authoring. Show a diff and permission changes. Apply through the normal validator after confirmation, with undo. Compare successful setup, comprehension, error detection, latency and cost to the non-AI path. Drop optional narration if it adds errors or no measurable value.

## 6. Delivery plan

Treat [the current eight phases](../.planning/ROADMAP.md) as the execution order. Dates come from [the public roadmap](ROADMAP.md) and are targets. A missed gate moves the date or requires an explicit scope decision. The experiments below are proposals within those phases. They do not mark requirements satisfied.

### Web alpha work packages

| Order, owner and existing coverage | Work to schedule | Demonstration required before moving on |
|---|---|---|
| **P1 · Platform** · FOUND-01–03 | Finish the integrated build and CI gates, verify the palette decision, package boundaries, token drift, negative fixtures, visual matrix, accessibility, performance, bundle and security checks from a clean install. | One clean run mapped to the release gates and deliberate bad fixtures that fail for the right reasons. Record deferred budgets separately. |
| **P2 · Core + connectors** · SIG-01–05, CONN-01–02 | Decide the identity and coverage ADR. Add migration and rollback, wa-sqlite with OPFS, incremental retention, idempotent normalizers, certification and backfill. Capture the first permitted histories. | Four keyless paths on real inputs. Replay identical windows, moves, reversions, partial reads and a 48-hour late item. Zero duplicate signals, no false anomaly, byte-identical rebuild, an interrupted migration recovers. |
| **P3 · Design + web** · FORM-01–07, A11Y-01 | In parallel with P2 after tokens, implement the nine forms, accessible tables and degradation rules. Use the event story to exercise time, freshness, provisional and missing data. | Every size and theme tested, non-color and reduced-motion modes, invalid manifests refused, keyboard and screen-reader paths verified. |
| **P4 · Core** · ENG-01–10, QUAL-03 | After P2, implement the engine and the smallest two-source comparison behind a flag. Add deterministic clocks, degenerate baselines, damping, explicit preferences, replay and the fixed-layout control. | Identical layout and explanations across runtimes with identical fixtures. A measured 60-widget run on reference hardware. No stale premise can earn an action. |
| **P5 · Web + design** · BOARD-01–09, A11Y-02 | Combine P3 and P4. Ship Next up, Daylight, context, Why, shelf, return behavior, command parity and undo in a responsive board. Test use with no model. | **M0 proof** at the end of P5. A real web board renders all nine forms with the live keyless inputs, green palette and performance harness. Observe a correction on screen, including while focused. |
| **P6 · Product research + core** · ALERT-01–05, QUAL-01/02/04, A11Y-03 | Launch the full consented replay runner, worth-it feedback and daily hero verdict. Run alert classification silently beside human judgments before activating permitted tiers. | Every delivery has feedback. Demonstrate quiet hours, dedupe, limits, stale suppression, demotion and clock changes. Show opt-in payload and withdrawal. Report missing labels. |
| **P7 · Connectors + privacy** · CONN-03–08 | Start feasibility work after P2. Ship only reviewed watch-only crypto, keyless price sources, approved user-supplied read-only Gemini exchange path and local TikTok/Takeout export parsers. | Demonstrate real allowed account, key storage and removal, expiry, no history spike, no mixed-account leak. Report unsupported combinations honestly. |
| **P8 · Product + web** · WDG-01–04, ONB-01–03, A11Y-04 | Complete twenty manifests, local entry decisions, first-run flow and progressive disclosure. Move from supervised pilots to 150 invited users across the five jobs. | **M1 proof.** At least five areas, all required widgets, ≥70% onboarding completion, time-to-orient study in flight, hero reporting live, replay collection running. No account needed for first value. |

**Critical path.** P1 → P2 → P4 → P5 → P6 → P8. P3 converges at P5. P7 depends on P2 and also gates P8. Research consent, recruitment, access reviews and certification have their own elapsed time. Do not wait for the corresponding UI phase to start them.

**First 30 / 60 / 90 days from authorization.** Aim for an instrumented, recoverable input and usability prototype by day 30. By day 60 show the first live corrected board with a measured static comparison or identify the exact unmet M0 gate. By day 90 have a supervised alpha cohort, first-week retention, alert trials and error review under way. Keep feature commitments conditional on evidence. Calendar targets never substitute for complete studies.

### Delivery of interest watches

Use P2 for source authority, stable identity, revision and coverage checks, P5 for paste-to-watch and a labeled rule preview, P6 for grouping and delivery, and P8 for first-run testing. Prototype live-looking market examples with explicitly synthetic records. Start external pilots on two certified public sources and user-supplied bookmarks. Native sharing and permitted server callbacks follow at M2–M3. Live contract data needs a successful transport test and documented display, retention and redistribution rights for the intended audience. Fold the work into Selected updates and re-estimate within the existing role budget.

### Feasibility work that can change dates

| Start | Owner | Test and contingency |
|---|---|---|
| Immediately | Data + web | [Four of eleven selected public feeds](../.planning/research/SENTIENT-OS.md#can-a-browser-actually-read-these-feeds) were readable in one Chrome experiment. Browser-managed revalidation worked on all four. Test production origins on Chromium, Firefox and WebKit, cache and redirect behavior, 401/403/429/5xx, malformed or empty inputs, late data and clock skew. Certify live subscriptions. Offer labeled local files when blocked. A snapshot cannot count as live. |
| Immediately | Business + data | Confirm [Open-Meteo commercial terms](https://open-meteo.com/en/pricing), attribution and a key-safe delivery model for actual use. Keep local solar calculations independent. If a required path is infeasible, seek a documented scope or provider change. No embedded shared secret or silent proxy. |
| Immediately | Research + privacy | Draft compensation, revocation, eligibility and age safeguards, recruit diary participants, arrange accessibility testing, start mail assessment scoping per the internal roadmap. Confirm [Gmail scope](https://developers.google.com/workspace/gmail/api/auth/scopes) and applicable review for the actual data flow. Mail waits for approval. |
| Before P7 implementation | Data + privacy | Recheck the [finance research](../.planning/research/FINTECH.md) against live permission, browser and market-data terms. Demonstrate that the web path meets the device keystore requirement for a user-provided read-only key. If it cannot, freeze that path and require a milestone decision. Never accept a seed phrase or move credentials to a proxy. Distinguish the Gemini exchange from Google’s AI product. |
| Before any relevant import | Product + counsel | Resolve [Takeout retention, rights and minor-user questions](../.planning/research/YOUTH-MEDIA.md). Permit only reviewed account-holder fields. Test archive limits, cancel, malformed and duplicate entries, missing time zones, partial history and deletion. No scraping fallback or primary follower, like or subscriber metrics. |
| M1 at latest | Platform + business | Begin Plaid production and Strava reviews, request Apple entitlement if appropriate, design ordinary permitted delivery if denied, allow two store review cycles, reserve external accessibility and security reviews for M2. No emergency-service guarantee. |

### From a credible alpha to a differentiated platform

| Target | What ships and why | Exit and failure decision |
|---|---|---|
| **M0 · Jan–Feb 2027** | Foundations and real web data. Use a visible static board to isolate data quality from ranking. | P5 proof above. If private subscription coverage is poor, test with compatible real sources, measure the excluded audience and decide whether to move native access forward in a revised roadmap. |
| **M1 · Mar–May 2027** | Full web alpha. Use two repeated decisions to earn the daily read. Begin the eight-week evidence clock as soon as a stable consented cohort exists. | P8 proof above. No relay, device sync, hosted AI or third-party code required. Underperforming ranking returns to the controlled experiment. |
| **M2 · Jun–Aug 2027** | Tauri on macOS, Windows and Linux. Glance, mini-board, Ambient, Chronoscope and Lens. TypeScript/Fastify relay, credential custody and delivery, E2EE sync, open release, Docker Compose and self-host parity. Use the beta to test convenience in daily work. | Require interim hero precision ≥0.62, published docs, independent security and accessibility reviews with blockers closed. Keep the higher week-eight thesis test. Pause scale if beta only works with an engineer nearby. |
| **M3 · Sep–Dec 2027** | React Native + native WidgetKit/Glance snapshots, approved Google and Plaid paths, billing, optional AI, approved 48-widget set, six themes, seven locales, store delivery, self-host distribution and support. | Hero ≥0.70, alert precision ≥0.80, all R1–R4 budgets met, WCAG 2.2 AA audit and published VPAT. Complete E4/E6 repeats and E7/E8. Delay a public claim or release when its gate fails. |
| **M4 · Jan–Mar 2028** | Reviewed SDK and marketplace, signed updates, Tier B connectors, RTL, contributor documentation and a widget jam. Publish the same interpretation tests for developers. | Aim for ≥120 published widgets, ≥25 above 1,000 retained installs. Resolve milestone versus +180-day wording before forecasting revenue. Rank by retention, comprehension, safety and support quality. |
| **M5 · Q2 2028** | Test bounded personal weights (±0.08), composite depth, seasonal comparisons, watch and e-ink. Research shared needs separately. | Keep adaptive weights only on replicated benefit over explicit preferences. Limit depth and processing. Discovery only for Teams until independent permissions and coercion safeguards are designed. |

**Resources.** [PRD §26.3](WidgetHub-PRD.md#263-team) assumes 5, 11 and 15 people respectively across M0–1, M2–3 and M4+. These are planning assumptions. With five people over the stated 20 weeks, gross capacity is 100 person-weeks, including design and product. Reserving 25% for integration, recruitment, review, support and unknowns leaves 75, with only three engineering roles. Budget the engineering fraction separately.

| Proposed M0–M1 allocation | Person-weeks of planned work | Accountable role |
|---|---:|---|
| Foundation closeout, automated checks and core test harness | 5 | Platform |
| Ingest, local storage, calendar correctness and provider feasibility | 12 | Backend with core |
| Engine, damping, rules and replay | 12 | Core |
| Forms, board and first-run experience | 14 | Web with design |
| Additional sources, catalog and certification | 12 | Backend with web |
| Design systems, research cohorts, accessibility and distribution prep | 20 | Product with design |
| **Planned work** | **75** | Product lead |

Treat this as a **capacity ceiling to test**, with a bottom-up estimate due after the first live read. Roles are shared. Engineering has roughly 45 of the 75 planned weeks, so the first five rows need at least ten weeks of design, research or QA contribution. If the work cannot split that way, replan. Each week of delay in the eight-week cohort moves the latest credible decision. Protect reliability, evidence, accessibility and consent first. Remove extra comparisons, model experiments, acquisition polish and nonrequired catalog variants in that order. Escalate unresolved required scope, hire for the actual constraint or move the date.

### Release and operational discipline

- **Build on every change.** Follow [TESTING.md](TESTING.md) and [PERFORMANCE.md](PERFORMANCE.md). Require ≥95% branch coverage in salience, layout, baseline and rules, deterministic golden layouts, all connector failure cases, palette and visual checks, accessible journeys, AI-off and egress tests. A stricter no-regression review applies to weight changes. Block any engine release with more than three percentage points of replay hero loss.
- **Measure the real board.** p95 full tick at 60 widgets on R1–R4 under 6/14/10/16 ms respectively. Cached cold start under 1.1/2.2/1.6/2.4 seconds. R1/R2 Glance under 180/320 ms. Keep the web main bundle below 180 KB gzip and incremental widget under 12 KB. Run scrub, idle, battery, memory and motion checks too. A placeholder shell passing its byte budget cannot close these gates.
- **Roll out independently.** Version the normalizer, comparison rule, score profile, surface and copy. Move from synthetic replay to consented silent evaluation to supervised pilot, then a small opt-in cohort before wider release. Preserve a local last-known-good profile and fixed-layout fallback. Never silently downgrade the privacy contract in a flag.
- **Respond by failure type.** Wrong identity, prohibited transmission or a false critical action stops the affected path immediately. Incorrect “all clear” withdraws the rule. Stale source disables dependent claims. Ranking regression restores the prior profile. AI failures remove narration. A revoked connector or widget cannot be restored by rollback. Publish status by connector and maintained failure guides, without personal details.
- **Review cadence.** Each week product, engineering and design inspect missed items, false alerts, wrong heroes, unknown coverage, accessibility complaints, latency and connector survival before growth. Every month review rights, support cost, pending approvals and weak cohorts. Every quarter refresh rivals, the benchmark and public claims.

## 7. How to prove leadership

### Measure the right thing even when the visit lasts seconds

Keep the [PRD metric tree](WidgetHub-PRD.md#232-metric-tree). **Confident Glances per Week** counts a session ending within 30 seconds without navigation or search, or a session with an action on a surfaced item. Keep ≥14 per weekly active user by GA +90 days. A bounce can satisfy the first condition. A wrong link can satisfy the second. Audit the proxy against correct decisions. Do not optimize opens or visits.

| Measure | Definition and decision |
|---|---|
| **Correct orientation within 12 seconds**, proposed primary comparative outcome | Of all assigned trials, the fraction in which the person correctly states the material change or absence, its consequence or required next step, and any relevant uncertainty by 12 seconds. Include timeouts, unsupported jobs and wrong answers in the end-to-end denominator. Score only what the task requires. A justified “unknown” is correct on a deliberately incomplete case. Blanket abstention fails known cases. |
| **Time to orient** | Keep PRD p50 under 12 seconds from opening, alongside trigger-to-answer time including unlock, launch and prompting. For E2 compute each participant’s week-four reduction relative to their own baseline on matched tasks and take the median. Target ≥40%. Publish p90, errors and failures separately. Predefine a time cap and include failures at the cap in sensitivity analysis. |
| **Hero precision** | Positive verdicts divided by all hero verdicts. Request at most once/day with a randomized eligible occasion. Separately report eligible sessions, prompts, response rate, respondents, user-weighted result, pinned heroes, unpinned heroes and ordinary days. A pin should not disguise weak ranking. |
| **Misses and false assurance** | Independently labeled important events unseen before the applicable deadline per person-week and per known opportunity. Track wrong “nothing changed” answers separately. Ask what should have surfaced even when the board showed nothing. A diary and planned tests supply the missing denominator. |
| **Alert precision** | Worth-it positives divided by delivered alerts, target ≥0.80. Below one T0/T1 marked negative per user-week. Also report deliveries without feedback, response-conditional approval, deduped user-level events, buzzing devices and alerts suppressed in error. Define delivered using platform evidence. Unknown delivery is a separate count. |
| **Trust and effort** | Apps opened before a correct decision, repeats within ten minutes, prompts, permissions granted, setup and weekly upkeep minutes, time to verify or correct, wrong actions after a correction and retained connection at day 90. Ask whether the person knew it was safe to stop. |
| **Reliability and inclusion** | Zero stale widget-hours without an age label. Separately count unauthorized egress, false resolution and unsupported high-consequence claims. Compare assisted and unaided completions across device, fluency, accessibility needs and coverage. Suppress small aggregate reports under the privacy policy. |

**Denominators matter.** If 60 of 100 delivered alerts receive a vote and all 60 are positive, the current release metric is 0.60. Report the 1.00 respondent rate of approval separately. Do not force a response to improve the number. If the gate proves unmeasurable or rewards coercion, submit a prospective metric change with evidence, preserve the original series and get approval before changing the release rule. Never convert unknown to success.

### Run two comparisons, then isolate the mechanism

1. **Controlled tasks.** Pre-register balanced cases for morning orientation, return after absence, pace to a goal, an unusual event and an interruption decision. Cross each with a useful change, routine day, correction, missing input and late duplicate. Use separate equivalent variants so one screen cannot teach the next answer. Independently label ground truth and the acceptable answer before showing any product.
2. **Natural use.** Against each participant’s current setup, retain their shortcuts, notifications and familiar placement. Then compare the strongest available rival for each job on its supported device, language, tier and normal permissions. Use their native advantages, including actions and voice. Run a matched-input comparison only where both support it. Publish supported-job coverage, permission burden, exclusions and full-journey failures alongside like-for-like results. Never treat inability to install a regional beta as a loss.
3. **Ablations.** Use identical evidence, typography and data for a chronological feed, a tuned fixed board, the fixed board with derived comparisons and a ranked board with the same comparisons. Include a stable hero-only variant if movement hurts. This isolates the value of interpretation, selection and motion. At M3 compare deterministic text to AI narration independently. If the fixed board wins, keep the better interpretation and reduce movement.
4. **Scoring.** Counterbalance order and task variants by participant. Give both tools equal orientation time and allow existing expertise. Separate first-use, week-four and week-eight results. Record first unprompted answer and best assisted completion, including time to fix a mistake. Blind adjudicators to product where possible. Resolve conflicting labels by a second reviewer and record disagreement. Include a task in which a plausible explanation is wrong.
5. **Inference.** Use a pilot to estimate paired disagreement and within-person variance, then size the confirmatory trial for the smallest useful difference at 80% or better power. Freeze the primary outcome, cohorts, comparison family, stopping rules and exclusions. Split holdouts by person and future period. Use participant-level resampling for paired 95% intervals. Adjust multiple rival comparisons, publish attrition and missing-data sensitivity. The PRD study sizes are discovery and validation targets, never automatic proof of superiority.
6. **Proposed claim rule.** On two consecutive stable releases, beat the strongest tested alternative for the named job by ≥10 percentage points on timely correct answers, with the adjusted interval excluding zero. Also satisfy E2 against the user’s stack. Pre-register a maximum acceptable increase of two points on missed-important opportunities and a maximum 0.1 extra false interruptions per person-week. Require the upper confidence bounds to clear those limits. No additional critical misses, wrong-account handoffs or privacy failures in the release suite. If underpowered, say “inconclusive”. A faster correct answer cannot excuse a failed guardrail.
7. **Publish a dated scorecard.** For each job report build, tier, platform, locale, n people, n trials, availability, correctness, time, misses, interruptions, setup, cost, error bounds, losses and the next decision. Name only tested alternatives and jobs. Refresh quarterly and after significant competing launches. Do not generalize a win on a Mac calendar scenario to Android, household coordination or all of digital life.

### Calendar for evidence and pivots

| Study from [PRD §23.6](WidgetHub-PRD.md#236-research--validation-plan) | Execution and output | Decision |
|---|---|---|
| Interest watches · M1 · 12–15 interviews, roughly 40 adults over four weeks | Compare matched interests under existing settings and WidgetHub. Record person-weeks, independently identified must-see events, deadlines, coverage, deliveries and votes. | Target ≥50% fewer unwanted interruptions, ≥90% surfaced on time, ≥80% worthwhile per delivery. Report uncertainty and missing votes. |
| E1 · before M1 · ≥24 people, seven days | Sample all five jobs and mixed fluency. Record each check, trigger, apps opened, misses, interruptions and the later consequence. Use local or redacted diary fields. | Test median ≥3 important misses/week. If smaller, locate the affected contexts. If few have a material problem, stop broad acquisition and revisit the job. |
| E2 · M1–M2 · 40 | Baseline and week-four paired orientation study. Include routine and incomplete days. | ≥40% median reduction and p50 <12 seconds with quality intact. Diagnose launch time, interpretation and misranking separately. |
| E3 · start in M1, continue M2–M3 · 150 | Longitudinal hero verdicts with weekly open-ended misses, week-eight readout and a held-out remediation cohort. Track recruitment, opt-in and retention separately. | ≥0.70 supports the thesis. At 0.55–0.69 limit expansion, correct the dominant failure and repeat. After remediation below 0.55 pivot to assisted manual curation. |
| E4 · M1 and M3 · 30 | Test each default widget with first-time users. Rotate short blocks to avoid fatigue, recruit enough for the specified exposure per widget. | ≥85% correct per widget, not pooled. With 30 judgments this means at least 26 correct. Rewrite or withhold failing widgets. |
| E5 · M2 · 30 | Compare still, normal and more active movement, repeat navigation and observed focus failures. | Keep the lowest movement rate yielding equivalent or better outcomes. Revisit the PRD churn band for still-mode users. |
| E6 · M2 and GA · 8 AT users | Complete top 20 journeys including setup, correction, handoff, alert controls, export and deletion without help. | Fix blockers and rerun the failed journeys before release. Small moderated studies complement the external audit. |
| E7 · M3 · 100 | Blindly classify candidate interruptions including quiet hours, duplicates and false emergencies. | Reconcile disagreement with the frozen set. No automatic expansion of T0. |
| E8 · M3 · 400 | Willingness-to-pay and choice study across actual Free, Plus, self-host and current-tool options, then a transparent purchase test. | Scale plans only when retention, conversion and measured service costs agree. Stated intent is not revenue. |

**Reconcile timing before recruitment.** PRD §2.4 wants E1–E3 evidence before M2, §4.1 targets 0.70 at M2, §23.6 locates E3 later, and the roadmap permits 0.62 at beta. Start collecting early, show E1, E2 and the available E3 trajectory before M2, and treat 0.62 as a limited beta floor only. If eight weeks have not elapsed, restrict exposure and seek a recorded timing decision. Do not label the thesis validated until the full study clears 0.70.

**Failure economics.** When the ranked hero misses, classify the first cause as missing access, bad source, bad normalization, bad comparison, wrong personal priority, overstability, too much movement or confusing copy. Repair the first broken step and replay against unseen people before tuning weights. If ranking fails, carry forward a user-ordered board with suggested changes, Why, stable alerts, cross-source comparisons, Lens and Chronoscope. If even that fails to reduce checking, narrow to a repeatedly successful job before investing in a marketplace.

## 8. Distribution and economics

### Earn distribution in the same order as trust

| Stage | Offer, audience and channel | Measure and stop rule |
|---|---|---|
| M1 private | Recruit the watch cohort through creator, campus and early-career communities. Where eligibility overlaps, enroll consenting participants within the broader 150-person alpha across five jobs and record the overlap. Include nontechnical households and people who prefer fixed boards. Start with a two-minute setup and a seven-day diary comparison. | Activation, unsupported-source rate, week-four correctness, eight-week precision and exits. Stop recruiting overrepresented enthusiasts if the primary job is underrepresented. |
| M2 public beta | Demonstrate one change across Glance, Why and a short Chronoscope replay using synthetic data. Publish the methodology, source compatibility and self-host guide alongside GitHub, homelab and personal analytics launches. | Correct first answer, one source still alive at day 30, setup support per successful install and voluntary verified self-host deployments. Fix the top incompatibility before adding channels. |
| M3 public | Lead with a short unprompted outcome, an explicit gap and the correction. Use store pages, creator demonstrations and accessibility documentation. Offer one-click redacted snapshots and importable view templates. Preview shared content and remove values, source tokens and private identifiers. | Day 30 retention ≥32%, NPS ≥40 by +90 days, meaningful repeat use and net margin by channel. Stop campaigns whose return depends on aggressive notifications. |
| M4 ecosystem | Recruit authors who solve an observed missed decision. Provide starter fixtures, review SLA, signed examples, manifest linter, appeal and takedown process, compatibility reports and clear license terms. Reward sustained use and accessibility. | Published supply and retained installs, author time to certification, support load, failure rate after an update and incremental successful decisions over a first-party template. Delist unsafe versions. |

A public demo should first show a true change, then make the source disappear. **The quality of the second screen is part of the sales argument.** Let people try the same demonstration locally. At GA publish which fields leave for each service, a connector status page, plain-language answers to the five recurring support problems and dated comparisons that include losses.

### Preserve the reason to pay

Keep the [PRD tiers](WidgetHub-PRD.md#242-tiers) as hypotheses. Free must let someone solve the first job indefinitely, including evidence, correction, privacy, accessibility and useful quiet days. Plus can sell managed operation, permitted metered sources, encrypted multi-device convenience, history within actual rights, richer rules and customization. Never hide age, uncertainty, revocation, export, basic control or urgent delivery behind an upgrade. A paid family bundle can fund separate accounts without cross-account visibility. Shared dashboards require a later design.

Honor [ADR-0010](adr/README.md) with a complete self-host path, provider requirements stated upfront, tested install, upgrade, backup, restore and teardown. Count verified deployments through voluntary proof, without an install beacon. Document exactly what hosted operation saves a user. Measure the time and cost of those saved tasks.

For this audience, test paid managed source monitoring, additional watches and delivery reliability. Track license charges and verification calls per active watch alongside saved checking time. Exclude trading-volume referrals and paid placement in personal alerts from the revenue model. Measure adult willingness to pay separately for cultural, creator and market interests.

### Reconcile margins before making pricing promises

The [unit economics table](WidgetHub-PRD.md#243-unit-economics) totals **$1.13** per paid active user monthly. The neighboring pricing rationale says **$1.90–2.40**. Free costs **$0.06–0.11** per active month in the draft. Obtain real quotes and use a consistent definition. This calculation uses the lower paid cost, assumes Plus alone, holds cost fixed for illustration and treats paid users as a share of all monthly active users. Fees, store mix, discounts, annual processing, refunds and taxes must be modeled explicitly before making a forecast.

For monthly realized price `P`, paid variable cost `C`, free cost `F` and paid fraction `c`, blended gross margin is `1 − (C + F × (1 − c) / c) / P`. Blended revenue per active user is `c × P`. With `c = 5.5%`, one paid user carries about 17.18 free users.

| Illustrative mix | Paid-only margin | Blended at $0.06 free | Blended at $0.11 free | Maximum free cost for 72% margin | Monthly blended revenue/user |
|---|---:|---:|---:|---:|---:|
| All monthly at $6.99 | 83.8% | 69.1% | 56.8% | $0.0481 | $0.384 |
| All annual at $59 ÷ 12 | 77.0% | 56.0% | 38.6% | $0.0144 | $0.270 |

The all-monthly case needs **6.76%** paid share at six cents free cost or **11.74%** at eleven cents to reach 72% at the lower paid cost. At $1.90–2.40 paid cost, the same monthly 5.5% case spans roughly **39–58%** blended margin. Even the original $0.42 blended revenue target exceeds $0.384. These are sensitivity checks, not actual business results.

**Decisions before paying for growth**

1. In beta, count provider calls, retries, paid items, support minutes and model cost using infrastructure totals and opt-in aggregates. Separate paid and free cohorts, monthly and annual, channel and provider utilization. Reconcile marginal cost, amortized compliance cost, gross margin and contribution margin separately.
2. Aim first to remove recurring free costs through local derivation, cache validation, coalesced reads, deterministic copy and direct connections. Keep narration under the stated $0.09 per Plus user/month and model optional. Never make personal data a revenue source.
3. Test plan boundaries and actual paid choice in E8. If cost still exceeds the envelope, reprice an optional hosted service, change the annual discount or negotiate provider terms before mass acquisition. Publish any limits in advance. Verify monthly churn ≤3.5%, cohort gross margin ≥72% and separately the ≥70% contribution target at GA +12 months. Track ≥5.5% paid share and ≥500 verified self-host deployments at that horizon.
4. Define acquisition headroom from measured cohort contribution after refunds and variable support. Use the lesser of observed cumulative contribution and a conservative payback budget. Until there is a retained cohort, keep acquisition experimental and capped. No speculative lifetime-value multiple.

## 9. Decisions and first ten working days

### Decisions for a proposed PRD amendment

The PRD is **v1.1, Amendment A1 applied, pending sign-off**. Older summaries refer to v1.0. [The count audit](../.planning/research/SENTIENT-OS.md#counts-worth-reconciling-before-estimating) explains why copying the header totals into a delivery forecast would be unsafe. Record the following decisions in order, then update the requirements, roadmap and ADRs together through normal review.

| Decision and accountable owner | Recommendation | Needed by |
|---|---|---|
| Which outcome owns the first screen? · Product | Saved interest to verified update for the 18–24 pilot. Keep calendar × daylight and the fixed board as controls. Treat local goal entry, new catalog rows and comparisons as proposals. | Before P2 designs harden |
| When can a watch interrupt? · Product + research | Board and digest by default. Trial an expiring, user-armed creator alert only under an explicit amendment. Keep quotes digest-only. | Before P6 activation |
| What is an edit, a coverage gap and a purge? · Core + privacy | Approve a versioned signal amendment, effective membership rules, transactional receipt and rollup semantics. Prefer narrower history over unprovable precision. | Before first migration and consented import |
| What is permitted on web? · Data + business | Per-source readiness, live browser and license evidence, supported alternatives and explicit blocked status. Distinguish keyless from cost-free commercial use. | Before P2 and P7 certification |
| What is the source of truth for scope? · Product + QA | Reconcile 97 IDs and 47 gate rows with footer counts. Freeze 20 alpha and 48 GA manifests from the candidate pool. Decide the 22 versus 18 connector list explicitly. Preserve A1 and all 62 internal web requirements until amended. | Before estimating catalog and release |
| Which evidence is sufficient for beta? · Research | Start E3 early. Retain the 0.70 thesis, limited 0.62 beta floor, 0.55 pivot and original alert denominator. Record nonresponse and the handling of uncertainty. | Before inviting participants |
| Where can summaries go? · Privacy + platform | Reconcile Brief sync, optional signal delivery, hosted narration and corpus collection with local-only promises. Default to the more restrictive path until each data flow is disclosed, consented and tested. | Before any external processing |
| Which release has the public SDK? · Product + developer relations | Use the §26 ladder of an internal preview at M3 and public reviewed marketplace at M4. Reconcile §4.4 and the M4 versus M4 +180-day retained-install deadlines. | Before GA commitments |
| What is a sustainable plan? · Business | Reconcile the two COGS figures, active-user denominator, unlimited language, Free cloud cost and annual mix. Gate promotion on measured contribution. | Before pricing pages or acquisition spend |

### The first ten working days

These tasks can overlap. A design prototype or a study brief can proceed while the integrated build is being verified.

| Day | Owner | Deliverable and acceptance criterion |
|---|---|---|
| 1 | Product + platform | Read the current integration status. Publish one phase-gate checklist, reprioritized decisions and a baseline of what is runnable. Do not treat the reference app as a product demo. |
| 1–2 | Research + privacy | Finalize the 18–24 watch interviews and E1 diary, compensation, withdrawal, eligibility and recruitment quotas. Arrange accessible participation. Prepare institutional or counsel review where required. |
| 2–3 | Data + web | Record a real deployment-origin compatibility table, conditional request evidence, terms owner, offline fallback and blocked path for each keyless source. Start the Google scope decision. |
| 2–4 | Core | Write the proposed ADR and a disposable SQLite proof for a recurring occurrence, out-of-order edit, A → B → A, cancellation, exact replay and revocation. Prove forward migration and rollback intent before adopting schema. |
| 3–5 | Product + design | Prototype paste-to-watch with include, digest and exclude previews, alongside matched fixed and ranked boards. Include a quiet state, an incomplete interval, a stale optional source, a correction and keyboard-only controls. |
| 4–6 | Core + design | Convert the [acceptance cases](../.planning/research/ORIENTATION-CASES.json) into synthetic testkit scenarios under normal implementation review. Record allowed statements, forbidden actions and expected visibility, without encoding an untested hero preference as ground truth. |
| 5–7 | Research | Pilot with six mixed-fluency participants, including assistive-technology use. Time first read, ask for the reason and next action, then present the contradiction. Treat this as study calibration only. |
| 6–8 | Web + core | Demonstrate a reversible vertical slice against an approved source or a labeled fixture. Revoke the grant mid-refresh, go offline, replay a correction and verify that redacted surfaces cannot leak the prior answer. |
| 8–9 | Product + engineering | Re-estimate by role, identify what does not fit, choose candidate manifests, start the long-lead approvals register and update the cost sensitivity with quotes. |
| 10 | Product lead | Record go, modify or stop for the first comparison. Review falsifying evidence, open gates, excluded users, next test owner and date. If verified watches fail, inspect missed events and source coverage separately for creator and market interests before expanding the catalog. |

### What should be true a year from now

Someone should be able to save an interest without an account, return to a verified answer, see one material change faster than they could reconstruct it themselves, verify the explanation, correct an assumption, trust that the correction will stick and close the product. On an ordinary day they should be able to leave just as confidently. The team should be able to show the comparison, the failures, the cost per retained user and the conditions under which another tool still serves that person better.
