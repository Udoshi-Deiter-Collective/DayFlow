# Sentient OS and the market for personal dashboards

**Research record · 15 December 2026**
Supports the [WidgetHub market leadership plan](../../docs/WidgetHub-Market-Leadership-Plan.md). The recommendations in that plan are proposals. The [WidgetHub PRD v1.1](../../docs/WidgetHub-PRD.md) and [accepted decisions](../../docs/adr/README.md) still govern the product.

## The finding that changes the roadmap

Sentient reduces the time it takes to **explain a task to an assistant**. WidgetHub can reduce the time it takes to **discover that a plan has changed and decide what to do**. The two overlap before the user has asked a question. Both need context, a way to discard noise, evidence that something is still true, and a small surface for acting on it.

The most valuable pattern in Sentient is the separation between **finding a possibility, checking it, preparing a response and letting a person proceed**. The largest risk in translating that pattern is treating a plausible story as current state. The highest-return change to WidgetHub is to preserve revisions, gaps and the scope of each read *before* implementing the ranking engine. The cost of adding those fields rises sharply once the first history has been collected.

### What changes for young adult interest watches

Sentient’s discovery, verification and reviewed handoff map to three different steps here. A user saves a creator’s claim, chooses a publisher able to verify it and sets the delivery rule. The permission to read one selected link grants access to that item. Grouping duplicate reports uses only sources the person selected and WidgetHub successfully checked. When a source stops responding, keep the dated evidence and expose the gap.

For a 21-year-old following a rate decision, an official statement, a creator explanation and a contract settlement can relate to the same meeting while answering different questions. A price tick or a repost cannot establish the official result. Compare WidgetHub against the participant’s actual saved links, creator notifications, issuer subscriptions and venue watchlist. Count missing answers alongside unnecessary interruptions. [Young adult research and pilot](../../docs/Young-Adult-Interest-Alerts.md)

### What the evidence supports

| Evidence | What I checked | Limit |
|---|---|---|
| Source | I inspected the public tree, Swift implementation, feature notes, test fixtures and scripts at [main commit 8d1dfb6](https://github.com/Sentient-OS-Labs/sentient-os/commit/8d1dfb6b664eac9c4db064b65b48344569a86e01), dated 2 December UTC. Its build metadata says 3.2.4, build 31. All source links below are pinned. | Static review of the Mac tree. I did not run the Mac or Windows products, grant permissions, execute third-party code or measure their accuracy. |
| Distribution | The [release list](https://github.com/Sentient-OS-Labs/sentient-os/releases) showed [3.2.9](https://github.com/Sentient-OS-Labs/sentient-os/releases/tag/3.2.9) on 11 December. The [website](https://sentient-os.ai/) also offers a Windows alpha, with a [Windows 3.1.9 release](https://github.com/Sentient-OS-Labs/sentient-os/releases/tag/windows-v3.1.9). | `git ls-remote` resolved tag `3.2.9` to [9e2f6c6](https://github.com/Sentient-OS-Labs/sentient-os/commit/9e2f6c68d31ec03a6c45084a32f706c2731350d7), also the target of several earlier tags. A release label alone cannot establish which code is in a binary. |
| Public commitments | I compared the [README](https://github.com/Sentient-OS-Labs/sentient-os/blob/8d1dfb6b664eac9c4db064b65b48344569a86e01/README.md#L7-L21), [public privacy policy](https://sentient-os.ai/privacy), [in-app disclosures](https://github.com/Sentient-OS-Labs/sentient-os/blob/8d1dfb6b664eac9c4db064b65b48344569a86e01/Sentient%20OS%20macOS/Views/Settings/PrivacyCopy.swift#L17-L52) and feature-specific guides against code. | Policies describe intended handling. A particular build, provider or configuration can differ. |
| User experience | I reviewed titles from the 60 most recent public issue results by creation time and read selected reports tied to dependencies below. | A convenience sample of reports and requests. No denominator, severity estimate, prevalence estimate or independent reproduction. Some refer to earlier releases. |
| Comparators | I reviewed first-party help pages, release announcements and repositories across operating systems, assistants, dashboards, personal analytics and planning. | Feature availability varies. Claims describe documented behavior. No head-to-head result or market share is inferred. |
| Local evidence | I inspected WidgetHub’s actual implementation, ran isolated foundation checks, exercised the app shell in Chrome, tested public feed readability and reproduced an identity conflict in the proposed schema. | These checks test feasibility and current scope. User outcomes remain unmeasured. |

### How to read the comparison

The source describes several distinct products sharing one memory. [Sidekick](https://github.com/Sentient-OS-Labs/sentient-os/blob/8d1dfb6b664eac9c4db064b65b48344569a86e01/README.md#L35-L63) takes an explicit task and operates apps. [Magic Reply](https://github.com/Sentient-OS-Labs/sentient-os/blob/8d1dfb6b664eac9c4db064b65b48344569a86e01/README.md#L64-L91) produces an unsent draft using current context and writing examples. [Proactive Intelligence](https://github.com/Sentient-OS-Labs/sentient-os/blob/8d1dfb6b664eac9c4db064b65b48344569a86e01/README.md#L93-L107) prepares likely next steps ahead of time. [Knowledge](https://github.com/Sentient-OS-Labs/sentient-os/blob/8d1dfb6b664eac9c4db064b65b48344569a86e01/Sentient%20OS%20macOS/Vault/Documentation%20-%20Knowledge%20Base%20%28Vault%29.md#L1-L16) is the readable, editable long-term record. [Agent Watch](https://github.com/Sentient-OS-Labs/sentient-os/releases/tag/3.2.5) adds oversight of ongoing coding tasks.

That segmentation matters. A user who wants an expense form completed is better served by a capable agent. A user who wants to know whether the reimbursement arrived, whether it is late by their standards and what source is missing has a different problem. That is the part WidgetHub should own.

## Inside Sentient OS

### 1. Separate first use from personal analysis

The [onboarding guide](https://github.com/Sentient-OS-Labs/sentient-os/blob/8d1dfb6b664eac9c4db064b65b48344569a86e01/Sentient%20OS%20macOS/Views/Onboarding/Documentation%20-%20Onboarding.md#L1-L25) describes lessons and model selection, then a usable Home with optional personal setup. The [source selector](https://github.com/Sentient-OS-Labs/sentient-os/blob/8d1dfb6b664eac9c4db064b65b48344569a86e01/Sentient%20OS%20macOS/Sources/SourceSelection.swift#L83-L100) sets a minimum of three selections for the first analysis. The [coordinator checks readiness](https://github.com/Sentient-OS-Labs/sentient-os/blob/8d1dfb6b664eac9c4db064b65b48344569a86e01/Sentient%20OS%20macOS/Ingestion/ProcessingCoordinator.swift#L375-L394) again when admitting the run. This minimum applies to initial analysis, **not** to using Sidekick. After useful knowledge is published, individual failures can remain visible without invalidating that milestone. See [completion handling](https://github.com/Sentient-OS-Labs/sentient-os/blob/8d1dfb6b664eac9c4db064b65b48344569a86e01/Sentient%20OS%20macOS/Ingestion/ProcessingCoordinator.swift#L520-L558).

**Transfer.** Let someone see useful public or local state before they trust the product with personal information. Measure first correct answer separately from first connection, first complete baseline and first successful background update. Opening Home, granting access and getting a usable result are different events.

### 2. Read the right source for the right purpose

[Source selection](https://github.com/Sentient-OS-Labs/sentient-os/blob/8d1dfb6b664eac9c4db064b65b48344569a86e01/Sentient%20OS%20macOS/Sources/SourceSelection.swift#L50-L113) distinguishes particular local sources. [Direct connector discovery](https://github.com/Sentient-OS-Labs/sentient-os/blob/8d1dfb6b664eac9c4db064b65b48344569a86e01/Sentient%20OS%20macOS/Connectors/DirectMCPProbe.swift#L10-L71) inspects exposed tools and, when supported, account evidence. The [request builder](https://github.com/Sentient-OS-Labs/sentient-os/blob/8d1dfb6b664eac9c4db064b65b48344569a86e01/Sentient%20OS%20macOS/Ingestion/ProcessingRun.swift#L12-L58) separates the current set of sources from work that can actually proceed. A saved connection can be unavailable for the selected model or purpose.

**Transfer.** Report “connected”, “read verified”, “this interval covered”, “used in this answer” and “allowed to leave the device” separately. A successful authentication screen cannot prove that a read returned the intended account, range or fields. In WidgetHub, a provider and an optional narrator should never depend on each other for basic eligibility.

### 3. Filter early and spend inference selectively

The [on-device triage implementation](https://github.com/Sentient-OS-Labs/sentient-os/blob/8d1dfb6b664eac9c4db064b65b48344569a86e01/Sentient%20OS%20macOS/Engine/Triage.swift#L26-L85) uses source-specific decisions, structural validation and rejection paths. [Calendar handling](https://github.com/Sentient-OS-Labs/sentient-os/blob/8d1dfb6b664eac9c4db064b65b48344569a86e01/Sentient%20OS%20macOS/Engine/Triage.swift#L296-L348) has its own input checks. A local pass can decide which items merit a summary before another model consolidates useful material. The [source guide](https://github.com/Sentient-OS-Labs/sentient-os/blob/8d1dfb6b664eac9c4db064b65b48344569a86e01/README.md#L135-L169) and [privacy policy](https://sentient-os.ai/privacy) explain why local analysis and subsequent hosted processing are separate choices.

**Transfer.** Use an even cheaper first pass for structured signals. Validate shape, normalize units and clocks, reject forbidden content, identify revisions and derive only requested metrics on-device. Use deterministic rules to decide what deserves space. Any later model receives the smallest allowed set of rounded facts. Eliminating body text at ingestion is stronger than hoping a summarizer removes it.

### 4. Keep progress separate from the material it processes

[CycleStore](https://github.com/Sentient-OS-Labs/sentient-os/blob/8d1dfb6b664eac9c4db064b65b48344569a86e01/Sentient%20OS%20macOS/Ingestion/CycleStore.swift#L532-L608) couples accepted work and cursor movement. Its [first-read floor and ongoing high-water mark](https://github.com/Sentient-OS-Labs/sentient-os/blob/8d1dfb6b664eac9c4db064b65b48344569a86e01/Sentient%20OS%20macOS/Ingestion/CycleStore.swift#L660-L683) allow historical descent and forward catch-up to resume. [Mail-specific commits](https://github.com/Sentient-OS-Labs/sentient-os/blob/8d1dfb6b664eac9c4db064b65b48344569a86e01/Sentient%20OS%20macOS/Ingestion/CycleStore.swift#L223-L267) and [page commits](https://github.com/Sentient-OS-Labs/sentient-os/blob/8d1dfb6b664eac9c4db064b65b48344569a86e01/Sentient%20OS%20macOS/Ingestion/CycleStore.swift#L316-L365) illustrate why a single last-sync time is inadequate. [Version-aware cleanup](https://github.com/Sentient-OS-Labs/sentient-os/blob/8d1dfb6b664eac9c4db064b65b48344569a86e01/Sentient%20OS%20macOS/Ingestion/CycleStore.swift#L711-L753) limits removal to consumed inputs.

**Transfer.** Keep independent cursors for backfill and live changes. Persist accepted rows, coverage and the corresponding checkpoint in the same local transaction. Do not discard WidgetHub’s signal history after deriving a metric. Sentient’s transient summaries and WidgetHub’s durable observations have different roles.

### 5. A calendar is a mutable collection

This is the strongest implementation lesson. The [ingestion guide](https://github.com/Sentient-OS-Labs/sentient-os/blob/8d1dfb6b664eac9c4db064b65b48344569a86e01/Sentient%20OS%20macOS/Ingestion/Documentation%20-%20Ingestion%20Pipeline.md#L138-L161) explains why a time cursor loses moved appointments. It describes an all-or-nothing read. The [current run code](https://github.com/Sentient-OS-Labs/sentient-os/blob/8d1dfb6b664eac9c4db064b65b48344569a86e01/Sentient%20OS%20macOS/Ingestion/IterativeRun%2BAppleCalendar.swift#L118-L158) is more nuanced. It rechecks the selected scope, captures a fresh window, retains unchanged results, computes a remaining count and can publish a partial marker. [CycleStore](https://github.com/Sentient-OS-Labs/sentient-os/blob/8d1dfb6b664eac9c4db064b65b48344569a86e01/Sentient%20OS%20macOS/Ingestion/CycleStore.swift#L635-L657) writes the marker with the summaries and checkpoint. The [earlier handling of skipped revisions](https://github.com/Sentient-OS-Labs/sentient-os/blob/8d1dfb6b664eac9c4db064b65b48344569a86e01/Sentient%20OS%20macOS/Ingestion/IterativeRun%2BAppleCalendar.swift#L80-L110) also means a zero remaining count cannot be interpreted as proof that every event became a summary.

**Transfer.** Make the distinction between **a complete read**, **all items successfully interpreted** and **no matching event** first-class. Partial success can prove individual facts. It cannot prove an empty schedule. A missing appointment in an incomplete window is not a cancellation. An explicit cancellation can invalidate its own occurrence. A later complete window can change membership without establishing why an item disappeared.

### 6. Publish a coherent version and protect user edits

Sentient stores linked Markdown. Its [vault builder](https://github.com/Sentient-OS-Labs/sentient-os/blob/8d1dfb6b664eac9c4db064b65b48344569a86e01/Sentient%20OS%20macOS/Vault/VaultGenerator.swift#L153-L191) checks the live folder before replacing it, preserves writing samples and stages updates. [VaultCloud](https://github.com/Sentient-OS-Labs/sentient-os/blob/8d1dfb6b664eac9c4db064b65b48344569a86e01/Sentient%20OS%20macOS/Vault/VaultCloud.swift#L348-L395) detects a change during the operation. The [validation routines](https://github.com/Sentient-OS-Labs/sentient-os/blob/8d1dfb6b664eac9c4db064b65b48344569a86e01/Sentient%20OS%20macOS/Vault/VaultValidation.swift#L56-L103) and [merge checkpoint](https://github.com/Sentient-OS-Labs/sentient-os/blob/8d1dfb6b664eac9c4db064b65b48344569a86e01/Sentient%20OS%20macOS/Proactive/VaultMergeCheckpoint.swift#L43-L81) illustrate output validation and exact-version recovery. Some guards run only on specific model paths. The ordinary freshness check hashes file metadata. It should not be presented as byte-level validation of every note.

**Transfer.** Keep SQLite signals authoritative. Stage a version of derived state against a known input revision, recheck scope and user preferences at publication, then atomically publish. Never let old work overwrite a correction or resurrect a disconnected source. Offer a human-readable record of the user’s own rules and evidence, with export and deletion. A machine-generated portrait of every person the user knows has no role here.

### 7. Detect, verify, prepare, then wait

The [first pass](https://github.com/Sentient-OS-Labs/sentient-os/blob/8d1dfb6b664eac9c4db064b65b48344569a86e01/Sentient%20OS%20macOS/Proactive/Proactive.swift#L43-L84) uses a seven-day window with an input budget. [Invocation and parsing](https://github.com/Sentient-OS-Labs/sentient-os/blob/8d1dfb6b664eac9c4db064b65b48344569a86e01/Sentient%20OS%20macOS/Proactive/Proactive.swift#L143-L159) disable web search and cap candidates at eight. [The next pass](https://github.com/Sentient-OS-Labs/sentient-os/blob/8d1dfb6b664eac9c4db064b65b48344569a86e01/Sentient%20OS%20macOS/Proactive/ProactiveResearch.swift#L246-L283) configures selected read access, with backend-specific differences, grounds proposals and caps the ready list at five. A [prepared action](https://github.com/Sentient-OS-Labs/sentient-os/blob/8d1dfb6b664eac9c4db064b65b48344569a86e01/Sentient%20OS%20macOS/Proactive/ProactiveResearch.swift#L38-L88) distinguishes the verification verdict, material the user sees, the destination, the route and the review note. Unverified is an explicit outcome. These are limits on the work and presentation. They provide no statistical guarantee of accuracy.

**Transfer.** Derive a bounded set of typed conditions from the permitted signals, then check current evidence independently. Keep zero valid as the number of proposed actions. Reuse the PRD’s one hero, three-item return ribbon and zero-to-three Brief actions. The entire board can have a hero even on a day with no recommendation. Use a normal comparator, a status update or a visible gap.

### 8. Freeze the handoff and track its outcome

The [home screen](https://github.com/Sentient-OS-Labs/sentient-os/blob/8d1dfb6b664eac9c4db064b65b48344569a86e01/Sentient%20OS%20macOS/Views/HomeView.swift#L1368-L1392) hands a reviewed card to the shared [command coordinator](https://github.com/Sentient-OS-Labs/sentient-os/blob/8d1dfb6b664eac9c4db064b65b48344569a86e01/Sentient%20OS%20macOS/Notch%20Magic/CommandCoordinator.swift#L562-L584). [SidekickCardContext](https://github.com/Sentient-OS-Labs/sentient-os/blob/8d1dfb6b664eac9c4db064b65b48344569a86e01/Sentient%20OS%20macOS/Notch%20Magic/SidekickCardContext.swift#L21-L69) snapshots the edited artifact, checks correspondence and supported account bindings, and removes only matching suggestions on success. The live path differs from the older diagnostic executor. The method that permits submission excludes research-only cards but does **not** itself require a confirmed verdict. A user press initiates agent work. It cannot prove an external outcome.

**Transfer.** A WidgetHub action should be a bounded local command or “Open in [source]”. Bind it to the currently displayed version, account and permission. Cancel the old handoff if any has changed. Distinguish opened, acknowledged, marked handled by the user, change verified at source, obsolete and expired. Preserve failed and canceled work for review. Payment, sending, calendar writes and arbitrary browser control stay outside this product.

### 9. Make preparation resumable and visible

The [scheduler](https://github.com/Sentient-OS-Labs/sentient-os/blob/8d1dfb6b664eac9c4db064b65b48344569a86e01/Sentient%20OS%20macOS/Scheduling/PluggedInAnalysisScheduler.swift#L7-L56) and [coordinator](https://github.com/Sentient-OS-Labs/sentient-os/blob/8d1dfb6b664eac9c4db064b65b48344569a86e01/Sentient%20OS%20macOS/Ingestion/ProcessingCoordinator.swift#L310-L345) consider activity, progress, pause state, retries, budget and whether another run owns the work. The [cycle](https://github.com/Sentient-OS-Labs/sentient-os/blob/8d1dfb6b664eac9c4db064b65b48344569a86e01/Sentient%20OS%20macOS/Proactive/ProactiveCycle.swift#L123-L192) checks which exact inputs a completed merge covered, with [cleanup after preparation](https://github.com/Sentient-OS-Labs/sentient-os/blob/8d1dfb6b664eac9c4db064b65b48344569a86e01/Sentient%20OS%20macOS/Proactive/ProactiveCycle.swift#L223-L276). The [launch description](https://github.com/Sentient-OS-Labs/sentient-os/blob/8d1dfb6b664eac9c4db064b65b48344569a86e01/README.md#L119-L134) illustrates overnight and idle processing. These mechanisms address recovery across a day, even when no foreground task is running.

**Transfer.** Keep a single owner for each source job, prioritize the visible board over backfill, checkpoint progress and show the last good update and reason for delay. On web, calculate freshness at open and resume then. [Chrome leaves periodic background execution to the browser](https://developer.chrome.com/docs/capabilities/periodic-background-sync). A guaranteed overnight run would be a misleading promise. On desktop, offer an explicit, visible idle policy within CPU and battery budgets.

### 10. Put progress in the same category as deadlines

[Agent Watch states and events](https://github.com/Sentient-OS-Labs/sentient-os/blob/8d1dfb6b664eac9c4db064b65b48344569a86e01/Sentient%20OS%20macOS/Agents/WatchedAgent.swift#L7-L73) distinguish ongoing work, an answer or approval needed, failure, resumption and completion. The [supervisor](https://github.com/Sentient-OS-Labs/sentient-os/blob/8d1dfb6b664eac9c4db064b65b48344569a86e01/Sentient%20OS%20macOS/Agents/AgentSupervisor.swift#L199-L217) can demand a test round, and [completion logic](https://github.com/Sentient-OS-Labs/sentient-os/blob/8d1dfb6b664eac9c4db064b65b48344569a86e01/Sentient%20OS%20macOS/Agents/AgentSupervisor.swift#L553-L575) checks structured claims and redirects some waiting cases to the user. This is a useful protocol, with a distinction between a test request and independent proof that a test passed.

**Transfer.** Treat delegated work as one optional Work source. A continuous integration run, export, build or user-owned AI task can expose a deadline, current state, proof link and need for a decision. Start with GitHub’s official status data when certified. An owner-approved adapter for other agents can follow at M4. Reading a status never conveys authority to approve tools, inspect employees, access prompts or supervise another person’s workflow.

### 11. Let people inspect what each feature shares

[Sentient’s policy](https://sentient-os.ai/privacy) describes local analysis, optional larger local models and distinct hosted paths. With some routes, selected context, screen content or writing examples can be processed remotely. The optional MCP knowledge mirror stores encrypted data and decrypts to serve requests. [In-app wording](https://github.com/Sentient-OS-Labs/sentient-os/blob/8d1dfb6b664eac9c4db064b65b48344569a86e01/Sentient%20OS%20macOS/Views/Settings/PrivacyCopy.swift#L42-L52) describes that boundary. The policy distinguishes basic analytics from optional additional reporting. The [diagnostics guide](https://github.com/Sentient-OS-Labs/sentient-os/blob/8d1dfb6b664eac9c4db064b65b48344569a86e01/Sentient%20OS%20macOS/Diagnostics/Documentation%20-%20Diagnostics%20%28Sentry%20%26%20TelemetryDeck%29.md#L29-L45) describes the release defaults. [3.2.9](https://github.com/Sentient-OS-Labs/sentient-os/releases/tag/3.2.9) adds page context beyond what may be visible in the reply box.

**Transfer.** Show the fields and destination for each capability. Separate source access, cross-source use, narration, layout sync, export and research consent. Give a person the local answer even if they decline every cloud option. Preserve the stricter WidgetHub posture of opt-in telemetry, no always-on install ping, no screen capture and no remotely readable personal knowledge mirror.

### 12. Put the test beside the failure mode

Sentient includes purpose-specific scripts for [reviewed cards](https://github.com/Sentient-OS-Labs/sentient-os/blob/8d1dfb6b664eac9c4db064b65b48344569a86e01/Scripts/test_sidekick_card_context.py), [source readiness](https://github.com/Sentient-OS-Labs/sentient-os/blob/8d1dfb6b664eac9c4db064b65b48344569a86e01/Scripts/test_processing_source_readiness.py), [source consent](https://github.com/Sentient-OS-Labs/sentient-os/blob/8d1dfb6b664eac9c4db064b65b48344569a86e01/Scripts/test_source_consent.py), [checkpoint recovery](https://github.com/Sentient-OS-Labs/sentient-os/blob/8d1dfb6b664eac9c4db064b65b48344569a86e01/Scripts/test_checkpoint_recovery.py) and [vault integrity](https://github.com/Sentient-OS-Labs/sentient-os/blob/8d1dfb6b664eac9c4db064b65b48344569a86e01/Scripts/test_vault_integrity.py). Some compile selected Swift components with local fixtures. This is evidence of test design only. No upstream result is assumed.

**Transfer.** Every new interpretation should bring a paired counterexample, a correction, a revoked source and a stale read. Run them first on the pure engine, then on the visible board, then in independent user research. A successful fixture proves a rule, while the user must still establish whether the rule mattered.

## What people asked for or reported

These examples identify tests worth buying early. The reports describe the stated versions and requests, **not a judgment about the latest binary**.

| User evidence | Scenario to simulate in WidgetHub’s own test harness | Acceptance condition |
|---|---|---|
| [#368, one calendar window repeatedly fails](https://github.com/Sentient-OS-Labs/sentient-os/issues/368) and [#353, long items consume retries](https://github.com/Sentient-OS-Labs/sentient-os/issues/353) | One unparseable event among 100, then an unchanged retry | The other 99 remain useful, coverage says partial, retry is bounded, no claim depends on the skipped event. |
| [#397, publication and checkpoint disagree](https://github.com/Sentient-OS-Labs/sentient-os/issues/397) | Kill the app between staged analysis, save and cleanup. Deliver a revision on restart. | One published version, no lost newer input and no duplicate alert. |
| [#377, account connected but verification fails](https://github.com/Sentient-OS-Labs/sentient-os/issues/377) and [#401, selected-page access requested](https://github.com/Sentient-OS-Labs/sentient-os/issues/401) | Login succeeds without the needed read, or a user narrows scope mid-run. | Distinguish provider grant from local filters. Block unauthorized reads. Preserve unrelated sources and offer a specific recovery step. |
| [#344, request for a history of actions](https://github.com/Sentient-OS-Labs/sentient-os/issues/344) | Open the provider, cancel there, return, then change the item elsewhere. | The board never calls a click “done”. Show what was verified, at what time and by whom. |
| [#314, reported quota surprise](https://github.com/Sentient-OS-Labs/sentient-os/issues/314) and [#358, slow foreground during analysis](https://github.com/Sentient-OS-Labs/sentient-os/issues/358) | Exhaust the budget during a long import or lose the selected model. | Preview optional cost, cap repeated context, stop discretionary work, preserve the complete deterministic board and resume from a checkpoint. |
| [#356, reported feature lock after analysis](https://github.com/Sentient-OS-Labs/sentient-os/issues/356) | Fail diagnostics and one optional connector during first use. | A usable board stays usable. No new permission or analytics opt-in is needed for recovery. |

**Reuse boundary.** Sentient publishes [AGPL-3.0 terms and a commercial licensing option](https://github.com/Sentient-OS-Labs/sentient-os/blob/8d1dfb6b664eac9c4db064b65b48344569a86e01/LICENSING.md). WidgetHub’s [license](../../LICENSE) and [distribution decision](../../docs/adr/README.md) assume Apache-2.0 for the open components. Use the independently specified behaviors and tests here. Do not import Swift, prompts, schemas, tests, assets, brand or dependencies from the project. Any actual reuse decision requires its own provenance and license review. This research makes no legal determination.

## Competitive tests

WidgetHub’s [original competitive landscape](../../docs/WidgetHub-PRD.md#54-competitive-landscape) underestimates existing context awareness, automation and direct local-first substitutes. These are comparison jobs, not a feature-count leaderboard. A provider’s documentation establishes an ability worth testing. Lack of a documented ability in this sample is not evidence that a rival lacks it.

| Benchmark and first-party evidence | Reason a person might choose it | Fair test for WidgetHub |
|---|---|---|
| [Sentient OS](https://sentient-os.ai/) | Rich context and the ability to act inside existing software. | Give both the same revised event and a stale source. Time a correct decision, the source check and the next useful step. Score task execution separately, where Sentient may win. |
| [Google’s new Gemini agent](https://blog.google/innovation-and-ai/products/gemini-app/new-gemini-agent/) | Google describes daily priorities, clashes, open tasks, proactive updates, app actions and user confirmation across several surfaces in its initial markets. | Compare first correct answer before a prompt, correction after a second change, absence of a false nudge and coverage of mixed-provider events. A morning summary alone has little strategic value. |
| [ChatGPT dots](https://help.openai.com/en/articles/20001530-getting-started-with-your-dot) and [scheduled tasks](https://help.openai.com/en/articles/10291617-scheduled-tasks-in-chatgpt) | Continuing a goal across conversations, connected apps, progress and user controls. | Compare setup and interruption burden over a week, including how the user finds unfinished work and checks the factual basis. Test the strongest current option available to each participant. |
| [Samsung Now Brief](https://www.samsung.com/ca/support/mobile-devices/how-to-set-up-and-use-now-brief-on-your-samsung-galaxy-device/) | Multi-domain cards and recommended actions reachable through lock-screen and widget surfaces with selectable topics. | Start with the phone locked. Measure safe first read, time through unlock, understanding and which source was last checked. |
| [Apple Watch Smart Stack](https://support.apple.com/guide/watch/see-widgets-in-the-smart-stack-apdecf142fb9/27/watchos/27) and [Pixel Watch At a Glance](https://blog.google/products-and-platforms/devices/pixel/pixel-watch-5/) | Native placement and contextual suggestions. Apple already uses more than time or frequency. | Use the real native entry point. Score time, surprise, false interruptions and performance when the next glance happens on another device. Do not claim watch parity before M5. |
| [DayDash, open beta](https://daydash.io/) and [Compass](https://github.com/sandgraal/compass) | Local-first aggregation, dashboards and personal analysis are already explicit product promises. Compass describes a morning brief across calendar, tasks, money and inbox. | Test personal setup time, quality of the default priority, and whether one correction consistently changes all views. Run cloud-off when both products support it. |
| [Zaati OS](https://github.com/mohsinht/zaati-os) | Approved-source workflows, versioned snapshots, schema validation, flexible publishers and a read-only dashboard. | Give a novice one supported source and no AI account. For a technical user compare how long it takes to add a new safe, verifiable interpretation. |
| [Exist](https://exist.io/page/faqs/) | Personal tracking with a declared minimum data window for correlations and a weekly refresh. | Ask which comparison is legitimate, how much history backs it and whether a gap or changed routine invalidates it. Score understanding over time, including low-data periods. |
| [Morgen Planner](https://www.morgen.so/guides/plan-your-day-using-the-ai-planner) | Scheduling against capacity, deadlines and preferences with preview and approval. | Compare recognizing a lost focus block and reaching the right calendar. Also measure rescheduling completion separately. Keep the specialist when the job is planning. |
| [Ohai](https://www.ohai.ai/en/features/) | Household logistics, document-to-calendar conversion, conflict management and coordination. | Test a carer’s own schedule against a permitted shared event. Score value without family surveillance. Multi-person delegation remains outside v1. |
| [Glance](https://github.com/glanceapp/glance), [community widgets](https://github.com/glanceapp/community-widgets) and [Third Screen](https://github.com/ericvaish/thirdscreen) | Self-hosted extensibility and a stable single-screen layout. Familiar positions can beat automatic movement. | Compare with a user-tuned fixed board as well as an untouched default. Include setup time, repeat navigation and weekly maintenance. |
| [Timelinize](https://timelinize.com/docs/importing-data) and [Screenpipe](https://github.com/screenpipe/screenpipe) | Local historical reconstruction from imports or captured activity. Screenpipe also describes workflow discovery and evidence-backed handoff. | Ask what changed since yesterday and whether a missing record matters. Compare time to evidence, privacy cost, storage and deletion effort. Accept that full-text historical recall is a different strength. |
| [Notion Custom Agents](https://www.notion.com/help/custom-agents) | Scheduled and event-triggered workflows over team sources. Manual dashboards are only one Notion use case. | Compare the cost of keeping a personal follow-up current. Measure whether the user can tell whose permission and evidence support it. Do not compete on collaborative workspace authoring. |
| A participant’s current combination of calendar, home screen, reminders and habits | Already installed, familiar, often free and fast. | This is the mandatory primary comparison. Let users keep their shortcuts, custom rules and notification settings. A win over a deliberately weak default is meaningless. |

### What the research can and cannot justify

- **Attention.** [Fitz and colleagues](https://static1.squarespace.com/static/57a40c19414fb54f51f8095f/t/685daca461a93c25f5b3dabe/1750969509917/2019%2BFitz%2BBatching.pdf) tested different delivery schedules in a randomized field study of 237 people. The results motivate testing predictable delivery and interruption costs. They do not validate WidgetHub’s exact 20-minute bundle window or tier limits.
- **Spatial memory.** [Findlater and McGrenere](https://www.cs.ubc.ca/labs/edapt/papers/findlater2004.pdf) found faster performance with a static menu than with an automatically adapting one in a 27-person study. A split menu is a different task from a dashboard, but the result makes a fixed, well-practiced control essential. Test repeated lookup separately from discovery of a new change.
- **Resuming after gaps.** [Epstein and colleagues](https://courses.cs.washington.edu/courses/cse440/20wi/assets/readings/PersonalInformatics-Epstein2015.pdf) studied personal tracking across three domains, including lapses and returns. Test an interrupted month, a changed routine and a new device. Offer a way to restart comparisons without losing an earlier period or mistaking missing entries for poor performance.
- **Explanations.** [Bansal and colleagues](https://www.microsoft.com/en-us/research/publication/does-the-whole-exceed-its-parts-the-effect-of-ai-explanations-on-complementary-team-performance/) found that adding explanations did not improve complementary performance in their study settings. Test the ability to spot a wrong or outdated answer, even when its explanation is persuasive.
- **Platform reach.** Apple describes [WidgetKit refresh budgeting](https://developer.apple.com/documentation/widgetkit/keeping-a-widget-up-to-date). Android documents [limits on periodic widget updates](https://developer.android.com/develop/ui/views/appwidgets/advanced). Specify the age and visible fallback of an answer on each surface. Measure end-to-end time with the host OS in charge.
- **Distribution.** Native defaults have an access advantage. Assistants can complete tasks. Specialists can optimize a single domain deeply. None of this research demonstrates that users will switch or pay for WidgetHub. The primary uncertainty is whether a more accurate default saves enough checking to become a habit.

## WidgetHub evidence

### Implementation snapshot

I used an isolated archive of WidgetHub commit `fa69d7825478603ee79caacec812226ae95743bc` with the workspace dependencies, Node 22.22.1 and pnpm 10.28.2 during active Phase 1 work. The checkout was changing. Results below are tied to that commit and are not a release certification.

| Check | Result at the snapshot | Meaning |
|---|---|---|
| [App](../../apps/web/src/App.tsx), [clock and entropy](../../packages/core/src/time/clock.ts), [project map](../../docs/ARCHITECTURE.md), [planned web work](../ROADMAP.md) | The browser showed the Lumen reference sheet. I switched all four themes in Chrome 159 without runtime errors. Core had time and entropy helpers. The connector, store, forms and replay packages were charters. | The key product interactions and empirical outcomes are prospective. |
| `pnpm test`, `pnpm boundaries:core-purity`, `pnpm tokens:check` | 61 tests across six files passed. The two named checks passed after compilation output existed. | This tests foundations, not user outcomes or a ranking engine. |
| `pnpm --filter @widgethub/web build` and `pnpm test:perf` | The sentinel built. The budget script reported 85,860 gzip bytes against 184,320 for the main bundle. Other ceilings were deferred. | A bundle result cannot establish real-board performance. See [budget status](../../docs/PERFORMANCE.md). |
| `pnpm typecheck`, `pnpm boundaries`, `pnpm validate:palette` | At this intermediate merge the runs flagged five color type mismatches, three unresolved web imports and a scan with seven raw-color hits plus two token-reference hits. | Recheck the current integrated branch before P2. The plan does not mark a phase complete, change these files or infer failures on later commits. |

**Integration recheck.** An isolated archive of `2baa5553e27916b170f5b94668061e69e03411c1` with the workspace dependencies subsequently passed build, lint, typecheck, boundaries, core purity, token drift, palette validation, 61 unit tests, the active performance check (85,891 bytes gzip) and bundle composition. The integrated [resolver configuration](../../.dependency-cruiser.cjs) now reads package export maps. A separate temporary configuration with just export maps plus import and default conditions also cleared the three unresolved imports while preserving the same seven deliberate fixture violations.

Using the project Playwright tests on an isolated preview port, I saw all eight accessibility checks pass and all four computed color checks pass. The eight screenshot assertions had **no reference PNGs in that archive**, so a run with snapshot updates disabled could not establish visual parity. This is a missing baseline at the stated revision. It does not show a pixel mismatch. I did not overwrite baselines, run the not-yet-complete composite CI gate or infer certification for a future board from the reference screen.

The [45 synthetic cases](ORIENTATION-CASES.json) turn proposed behavior into reviewable expectations. The first 16 use a shared calendar fixture. Seventeen isolate coverage, chronological ordering, attention and privacy rules. Twelve more exercise interest selection, source authority, duplicates, fee comparisons, market state and one-time delivery. They are design inputs for future testkit work, not results from WidgetHub.

### Counts worth reconciling before estimating

I counted rows rather than copying totals from headings. The [requirements file](../REQUIREMENTS.md) has 62 web-alpha IDs. In [PRD Appendix A](../../docs/WidgetHub-PRD.md#appendix-a--requirements-register), rows beginning with a WH identifier yield **97 unique requirements and 47 explicit Gate markers**, compared with 96 and 38 in the footer. [Section 10.2](../../docs/WidgetHub-PRD.md#102-launch-catalog-first-party-v10-ga) lists **58** named candidates across eight areas, counting 8 + 13 + 10 + 8 + 6 + 6 + 4 + 3. WH-080 calls for **48** at GA. [Section 15.3](../../docs/WidgetHub-PRD.md#153-connector-catalog--cost-keys-and-licensing) and [the data-source register](../../docs/DATA_SOURCES.md) list **22** Tier A rows, while Appendix D still says **18**. The [visual specification](../../docs/WidgetHub-Visual-Spec.html) adds an eighteenth numbered plate for A1.

Count differences are decisions to make explicit. They are not permission to discard the A1 work or to count planned widgets as working products.

### Why event revisions must be decided in Phase 2

I executed the [PRD §14.1 table and indexes](../../docs/WidgetHub-PRD.md#141-local-store) against in-memory SQLite with a minimal parent source. The following reduced fixture reproduces the decisive part using a single occurrence.

```sql
CREATE TABLE example_signal (
  source_id TEXT, stream_key TEXT, upstream_id TEXT, ends_at TEXT
);
CREATE UNIQUE INDEX upstream_uq
  ON example_signal(source_id, stream_key, upstream_id)
  WHERE upstream_id IS NOT NULL;
INSERT INTO example_signal VALUES ('mine', 'calendar.events', 'series#occurrence', '16:30');
INSERT OR IGNORE INTO example_signal VALUES ('mine', 'calendar.events', 'series#occurrence', '16:30');
INSERT OR IGNORE INTO example_signal VALUES ('mine', 'calendar.events', 'series#occurrence', '17:10');
SELECT COUNT(*), MAX(ends_at) FROM example_signal;
```

**Observed result with the reduced fixture is one row ending at 16:30.** With plain inserts on the PRD schema, both the retry and the revised item raised the same uniqueness conflict. A distinct revision key preserved both versions. Updating the original in place would erase the history required for the diff ribbon. The current index can support immutable versions if the connector contract explicitly makes `upstream_id` a **versioned observation key** and retains a separate stable occurrence key. The schema itself cannot choose that meaning.

[Calendar recurrence identity in RFC 5545 §3.8.4.4](https://www.rfc-editor.org/rfc/rfc5545.html#section-3.8.4.4) refers to the original occurrence, even if the start is moved. [Sequence semantics](https://www.rfc-editor.org/rfc/rfc5545.html#section-3.8.7.4) help when publishers supply reliable revisions. Include tests for reused sequence values, moved instances, expansion bounds, cancellations and changing time zones. Never turn the *new* start time into the stable identity of a moved item.

### Can a browser actually read these feeds?

On 15 December I used a clean, headless Chrome 159.0.8154.58 page served from loopback HTTP. Each URL received a plain cross-origin GET with credentials omitted, no referrer and a 15-second timeout. A positive result required readable response text with a calendar or feed marker. I separately checked HTTP status, response headers and a format marker outside the browser with the same Origin header. No personal URLs or credentials were used. These are observations from one network and time. No publisher is certified by this test.

| Public example | HTTP check | JavaScript could read the response | Readable validators in the page |
|---|---|---|---|
| [W3C Web Platform Incubator calendar](https://www.w3.org/groups/cg/wicg/calendar/export/) | 200, calendar | No, CORS | — |
| [W3C blog](https://www.w3.org/blog/feed/) | 200, RSS | Yes | Neither ETag nor Last-Modified |
| [BBC News](https://feeds.bbci.co.uk/news/rss.xml) | 200, RSS | No, CORS | — |
| [Glance releases](https://github.com/glanceapp/glance/releases.atom) | 200, Atom | No, CORS | — |
| [CalendarLabs US holidays](https://www.calendarlabs.com/ical-calendar/ics/76/US_Holidays.ics) | 200, calendar | No, CORS | — |
| [England and Wales holidays](https://www.gov.uk/bank-holidays/england-and-wales.ics) | 200, calendar | No, CORS | — |
| [NASA](https://www.nasa.gov/feed/) | 200, RSS | Yes | Last-Modified |
| [Office Holidays USA](https://www.officeholidays.com/ics/usa) | 200, calendar | No, CORS | — |
| [IETF upcoming meetings](https://datatracker.ietf.org/meeting/upcoming.ics) | 200, calendar | No, CORS | — |
| [Public tournament calendar](https://raw.githubusercontent.com/thatbritguy/world-cup-ics/master/ics/world-cup-2026.ics) | 200, calendar marker in plain text | Yes | Neither |
| [Public research deadlines](https://raw.githubusercontent.com/GreenyNg/research-opportunities/main/research_calendar_master.ics) | 200, calendar marker in plain text | Yes | Neither |

The first five were the initial sample. I deliberately sought additional positive controls. Two further URLs returned 404 and one calendar response lacked a matching marker in the first 2 KB of the HTTP check. Those three are excluded. **Four of eleven readable-format endpoints passed in the page. This is a feasibility demonstration, not an estimated success rate.** A readable GET alone does not prove conditional requests, credentials, redirects, terms or privacy suitability. The [browser’s CORS rules](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CORS) apply even when a person can download the file directly.

**Second experiment with conditional reads.** I repeated the four successful public URLs in a fresh Chrome context. After an ordinary GET, I requested each with `cache: 'no-cache'` and no script-supplied validators. Chrome’s network trace showed `If-None-Match` and HTTP **304** on all four repeat reads. NASA also carried `If-Modified-Since`. Page code received HTTP **200** with the cached body on all four. On NASA only, a separate attempt setting `If-Modified-Since` from JavaScript failed the CORS preflight despite the earlier readable Last-Modified value.

For public feeds, test [browser-managed revalidation](https://developer.mozilla.org/en-US/docs/Web/API/Request/cache), [network status](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Conditional_requests) and deduplication separately. A 304 cannot prove that all calendar entries parsed. Verify isolation, retention and deletion before caching private responses. Repeat on each target browser and origin.

Reproduce against each intended deployment origin in the browser console on a page you control, using only a public test URL. Inspect the response headers and the browser error alongside an ordinary HTTP check. Avoid logging content or private subscription URLs.

```js
for (const cache of ['default', 'no-cache']) {
  const res = await fetch('https://www.w3.org/blog/feed/', {
    cache, credentials: 'omit', referrerPolicy: 'no-referrer',
    signal: AbortSignal.timeout(15000)
  })
  const body = await res.text()
  console.table({
    cache, status: res.status,
    readableFeed: /BEGIN:VCALENDAR|<(rss|feed)(\s|>)/i.test(body),
    etagVisible: res.headers.has('ETag'),
    modifiedVisible: res.headers.has('Last-Modified')
  })
}
```

**Implications for the first shipped board**

1. Require a live cross-origin read, cache/revalidation behavior, bounded input parsing, failure UX, publisher rights and attribution evidence for each supported feed. Keep at least one certified live ICS and RSS path. Use a first-party published sample for demos if needed. A demo or manual import cannot satisfy the live gate.
2. Let a person open a file locally or try another publisher when a subscription is unreadable. Label the file as a snapshot with its coverage. Avoid an invisible public proxy, disabling browser protections or offering a subscription that never updates.
3. Treat a protected calendar URL as a secret. Keep it out of shared layouts, exports, logs, telemetry, narration, source links and page history. Use a provider link only when a safe, explicitly supported destination exists.
4. Separate **access** from **commercial permission**. [Open-Meteo’s pricing](https://open-meteo.com/en/pricing) distinguishes noncommercial free access from commercial service. Decide the approved route before external use. Confirm terms for self-operation or another licensed source, or obtain an approved client pattern. Do not embed a shared key to hit a milestone. Solar calculations can still provide first value without network access.
5. Test pressure on [browser storage](https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria). Ask for persistence where supported, explain the result, export and restore, and stop the cursor advancing on failed writes. An evicted origin cannot vouch for yesterday’s state.
6. Preserve the metadata-only mail boundary. [Google’s scope table](https://developers.google.com/workspace/gmail/api/auth/scopes) distinguishes headers and labels from message bodies and describes restricted-scope assessment conditions. A count of unread messages is not proof of a promise or a reply owed. Review the precise proposed data flow before committing to scope, schedule or assessment cost.

### Source access for the initial audience

In a separate credential-free Chrome test from loopback, NASA RSS and the official go-ethereum release endpoint returned readable data. Browser access failed on the sampled YouTube channel feed, Kalshi series, SEC press feed and Fed monetary-policy feed. This is a transport result from one origin and date. Rights, quota and freshness require per-source review. Launch a manual watch when live verification is unavailable and label its coverage. Preserve exports as historical context. [Source-by-source pilot findings](../../docs/Young-Adult-Interest-Alerts.md#which-sources-can-support-the-promise)

### Refresh rules

At each milestone, record a new dated comparison with product, build, OS, country, tier, permissions, network condition and tested job. Recheck source commits and releases independently. Re-run feed tests on all supported browsers and real deployment origins before each connector release. Have maintainers review changed terms and policy text. Keep obsolete observations labeled with their dates so an old failure cannot silently become a permanent competitive claim.
