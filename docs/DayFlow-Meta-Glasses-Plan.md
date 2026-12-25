# DayFlow on Meta glasses

Product and engineering proposal • 25 December 2026 • No implementation or platform approval implied

## 1. What to build first

Let someone walking between appointments ask what changed, capture a follow-up and get back to what they were doing. Give them a short answer and a place to pick up the details in DayFlow. Start with Glance on a paired phone, one explicit turn at a time. Make the experience useful with the camera off.

The first demonstration should work with a test calendar and the user's own Tasks list. Move the next meeting forward ten minutes. Ask “What changed?” Hear “Your next meeting moved up ten minutes. It starts in twelve.” Say “Remind me five minutes before to bring the prototype.” Verify that the task appears once with the correct reminder, survives reload and opens from the conversation. Change the meeting again. A fixed reminder must be described as fixed, unless a separately implemented event watcher updates it.

**Proposed first release** — foreground voice, next event, top changes, task capture and a link back to the full view. Use an explicit start control on the phone. The first session is hands-free after activation only where follow-up listening has been verified. Treat a wake phrase, locked-phone use, physical controls, proactive speech, photos and in-lens output as separate capabilities.

## 2. How Mai fits

[Mai](https://github.com/dcrebbin/meta-glasses-api) demonstrates a memorable interaction. Someone addresses a named chat using the glasses, sends text or a photo and receives a short response. Its extension runs in a signed-in browser using a separate Messenger account. The [conversation component](https://github.com/dcrebbin/meta-glasses-api/blob/c02ce8e5511d066ab6663fa1d7ef90a1b6b166ea/src/app/content/conversion-screen-view.tsx) observes changing page elements, dispatches text, vision and speech requests and interacts with the message composer. The [extension manifest](https://github.com/dcrebbin/meta-glasses-api/blob/c02ce8e5511d066ab6663fa1d7ef90a1b6b166ea/wxt.config.ts) requests access to all URLs. [Upstream reports](https://github.com/dcrebbin/meta-glasses-api/issues) include unreliable monitoring and long readouts. There is no dependable device event API here.

[DF-172](DayFlow-PRD.md) and [ADR-0015, decision 8](adr/README.md) restrict outside messaging networks to handoff. A direct Mai integration would require a product decision changing both, an updated threat model and documented platform authorization. The proposed exception below keeps DayFlow Messenger and its private conversations outside the pilot. The [MIT license](https://github.com/dcrebbin/meta-glasses-api/blob/main/LICENSE.md) covers code reuse. The [project terms](https://github.com/dcrebbin/meta-glasses-api/blob/main/TERMS_OF_USE.md) also specify explicit informed consent. Neither establishes permission from the messaging platform.

| Option | What it can establish | Cost and decision |
|---|---|---|
| Direct Mai pilot | Can a wearer reliably reach Glance by addressing a named chat without opening DayFlow? | Test with synthetic events now. Run a live comparison only with platform authorization and the proposed exception |
| Glance in a phone browser with paired audio | Value of voice queries and capture using today's web application | First experiment. Browser audio routing, background suspension and network speech are risks |
| Phone companion with Meta's Wearables Device Access Toolkit | Supported device sessions, on-device speech where available, intentional image capture and model-specific controls | Preferred device integration. Budget for mobile development, real hardware and publishing review |
| Phone share sheet or file picker | User-selected photos already on the phone | Useful fallback when direct camera access is unavailable. Verify each OS separately |

Meta describes a developer preview with test release channels. Its [iOS](https://github.com/meta/meta-wearables-dat-ios) and [Android](https://github.com/meta/meta-wearables-dat-android) repositories document mock devices, permissions, speech, in-stream photos and Display features. Both label standalone high-quality capture and synchronized camera-stream PCM audio experimental and unavailable for production publishing at review time. Check the selected SDK version, hardware, firmware, country, account and release channel before committing to a feature. Record the tested combination and date. Never infer availability from a mock.

### 2A. Proposed exception for a direct Mai pilot

**Decision requested at pilot review** — permit an isolated, opt-in Glance command channel for one paired wearer and one dedicated conversation. Keep the general inbox, unrelated threads, contact discovery, group monitoring, historical import and Matrix bridging out of scope. Keep the existing CI check in the DayFlow repository. Maintain any experimental extension separately. Moving code elsewhere does not itself authorize use.

**Proposed DF-172 wording** — Outside messaging networks remain handoff only except for a documented, platform-authorized Glance pilot. The pilot may process new commands deliberately addressed to the paired assistant and return bounded replies to that same conversation. It must be individually revocable and disabled by default. No external messaging credentials or general-purpose bridges enter DayFlow.

If adopted, align PRD §15.5, the DF-172 acceptance test, ADR-0015 decision 8 and [Messenger Phase 7](DayFlow-Messenger-Plan.md). Retain the restriction on collecting session cookies. Record a pilot owner, end date, permitted participants and stop conditions. This proposal leaves the current policy in force.

**External feasibility** — [Meta states that automated collection requires prior permission](https://about.fb.com/news/2021/04/how-we-combat-scraping/). Confirm whether the precise read and reply mechanism is authorized. A user's consent and a dedicated chat alone do not settle this. If permission is unavailable, evaluate a supported business messaging endpoint separately, first checking whether glasses can actually address it and read its replies. Otherwise keep the direct integration simulated and continue with paired audio.

### 2B. How the Mai integration would work

1. **Test the destination manually first.** With consenting participants and harmless messages, check whether the target glasses can select the intended conversation by name, send a message and announce a human reply with the phone locked. Record wrong-recipient errors, truncation and how many prompts it takes. This tests the main product assumption before investing in automation.
2. **Build a synthetic adapter.** Pin upstream commit `c02ce8e5511d066ab6663fa1d7ef90a1b6b166ea`. Use the [background handlers](https://github.com/dcrebbin/meta-glasses-api/blob/c02ce8e5511d066ab6663fa1d7ef90a1b6b166ea/src/app/background/index.ts) as integration seams. Map `AI_CHAT` to a Glance text turn. Disable `AI_VISION` and `AI_TTS` initially. Remove provider keys, message logging, call monitoring and broad host permissions from the pilot design. Use fixture messages and a fake reply sink before live access.
3. **Pair from authenticated DayFlow.** A one-use code binds one adapter instance to a signed-in workspace. Issue a short-lived, revocable capability limited to submitting allowed turns and receiving their replies. Never transfer Messenger cookies, DayFlow session tokens or provider credentials to the other application. Show a connected-device entry with last use and disconnect.
4. **Keep execution in the workspace.** For the first experiment, require an active DayFlow tab in the same browser profile. Use an origin-checked extension channel scoped to the paired tab. Send only a turn ID, timestamp, source type and bounded command text. Verify the sender, exact conversation and participant set at the adapter before forwarding. If reliable identity or message IDs are unavailable, stop live processing. Drop stale, repeated, outgoing and pre-pairing messages. Never execute a backlog after reconnect.
5. **Restrict results to the channel.** Start with synthetic calendar data and a test task list. Allow a generic status, next-event countdown and task draft. Show private details and approval controls only in DayFlow. Require a click to commit even a task from this channel. A Messenger message is insufficient proof of the wearer's identity. Return a short text response only after rechecking the conversation. If the workspace is closed, report unavailable without saving the request.
6. **Evaluate one photo separately.** After text passes and permission covers images, accept one deliberately sent test flyer and prepare a draft. Never auto-create an event or promise removal of the copy held in Messenger. Test native message readout before adding any generated audio attachment.

**Pilot comparison** — Run 30 identical harmless requests per path across quiet and noisy conditions, locked and unlocked phones, browser restarts and network loss. Compare Mai with paired Glance audio on correct destination, successful audible replies, screen touches, median latency and setup effort. Require zero wrong-thread replies, unintended writes or duplicate drafts. Stop immediately on any privacy failure. Advance Mai only if it materially reduces phone interactions while meeting the same privacy and reliability criteria.

**Planning allowance** — Allow half a day for manual routing checks and 3–5 engineering days for a fixture-based adapter and tests. Re-estimate live integration after confirming platform access and reliable sender identification. This work is separate from the web pilot estimates below.

## 3. Interaction roadmap

Examples are proposed utterances within an active session. Users should never have to learn exact syntax. Each answer begins with the useful fact, then offers at most one next step. Aim for 25 words or fewer per turn. “Stop”, “repeat”, “more” and “open on phone” always take precedence.

| Priority and user need | Example request | Response and effect |
|---|---|---|
| P0 • Decide what deserves attention | “Give me my Glance.” | “One deadline is at risk. Your next meeting is in 25 minutes. Want the deadline?” Use the current scenario and existing ranking |
| P0 • Catch up after being away | “What changed since lunch?” | Give the two highest-ranked verified changes since the requested time. If history is missing, offer current state. Keep the visual unread marker independent |
| P0 • Avoid a missed meeting | “When am I due next?” | Give local time and time remaining. Flag overlaps. Suppress titles by default. Distinguish unavailable data from an empty calendar |
| P0 • Remember a promise | “Remind me tomorrow at nine to call the printer.” | Resolve time zone and clarify ambiguous hours. Read back the date and time. Offer undo after the local write succeeds |
| P1 • Capture an idea | “Save a note for the studio project.” | Ask for the note, save in Notebook with a source label, offer to open it. Ask when multiple projects match |
| P1 • Prepare while walking | “Give me thirty seconds on my next meeting.” | Use the event and permitted related material. State one unresolved item and one question. Show links on the phone |
| P1 • Understand a priority | “Why did that move up?” | Explain the actual score drivers, such as an earlier due time. “Only show work” scopes the next answer temporarily |
| P1 • Keep moving while listening | “Pause Spotify.” “What’s playing?” | Use the active Spotify Connect device. Name it if ambiguous. Never silently move playback or claim the glasses are a Connect endpoint |
| P1 • Stay focused | “Give me 20 minutes of focus.” | Offer a local timer and suppress optional spoken updates. Show any routine requiring approval on the phone. Leave system Do Not Disturb unchanged |
| P2 • Turn a flyer into a plan | “Save this event.” | Extract title, date, time and venue from one selected image. Highlight uncertainty. Show a calendar draft for review |
| P2 • Act on a whiteboard | “Pull out my action items.” | Show candidate tasks with supporting text. Ask which are the user's. No automatic assignment, sharing or meeting recording |
| P2 • Reduce reading effort | “Read the next step.” | Read one numbered instruction from a selected page or photo, then support next, back and repeat. State when text is illegible |
| P2 • Handle an interruption | “Tell them I’m running late.” | Resolve the event and draft only. Show recipients and message on the phone for approval through the supported provider |
| P3 • Fewer unnecessary alerts | “Only tell me if my next meeting changes.” | Offer a time-limited watch. Notify once per meaningful change, deduplicate across devices and expire at meeting start |
| P3 • Display-equipped models | “Show the next two things.” | One glanceable card with time and a short label. Provide equivalent speech or phone output. Avoid full dashboards |

**Example of recovery.** If two events overlap, ask “The 2 o’clock review or the 2:15 call?” Keep only those references for the next turn. If the user says “cancel”, discard the choice. If the calendar changes before confirmation, resolve again. A generic “yes” must never approve a stale or unrelated proposal.

## 4. Engineering design

The checkout has a web application and Fastify relay. A native mobile target would be new work. Glance already has contextual responses, voice, memory, action policies and access to user content. Keep a single source of truth for each action.

~~~text
Foreground Glance, simulator, or future phone companion
  → final utterance or explicit one-shot attachment
  → authenticated account scope + available capabilities + privacy state
  → allowlisted intent parser → permitted data readers → concise response
                            ↘ policy → local command or phone proposal
  → spoken result, optional card, and link to the underlying item
~~~

### Web implementation map

Paths below are relative to [the workspace](../apps/web/src/workspace/).

| Area | Existing code | Proposed change |
|---|---|---|
| Session | [glanceVoice.ts](../apps/web/src/workspace/glance/glanceVoice.ts), GlanceDrawer.tsx | Add a compact listening view with explicit start, stop, text alternative, route check, and visible capture status. Reuse dictation first. Avoid concurrent live and dictation sessions |
| Brief | [glanceLocalBrain.ts](../apps/web/src/workspace/glance/glanceLocalBrain.ts), glanceSurfaceContext.ts, briefing/ | Derive a small structured brief from current authorized data. Add source time, baseline and provenance. Render speech separately from markdown |
| Changes | engine/, why/, state/ | Identify real comparable snapshots per source. Save an account-scoped spoken checkpoint only after successful delivery. On first use say when comparison begins |
| Calendar | [glanceMeetingPrep.ts](../apps/web/src/workspace/glance/glanceMeetingPrep.ts), glanceIcs.ts | Reuse conflict detection and event selection. Start with time only. Require separate opt-in before using related mail |
| Writes | [glanceActions.ts](../apps/web/src/workspace/glance/glanceActions.ts), tasks/taskActions.ts, glanceTaskPort.ts | Add a strict wearable allowlist before existing policy. Use shared task commands and read back persisted records. Never feed untrusted text directly to the direct-user action dispatcher |
| Notes and files | [glanceNotebookWrite.ts](../apps/web/src/workspace/glance/glanceNotebookWrite.ts), notebook/addFile.ts | Lazy-load Notebook. Keep extracted text by default. Persist the original only when the user chooses it |
| Reminders | tasks/ReminderHost.tsx, tasks/reminders.ts | Test notification permission, app suspension and multi-tab delivery. Distinguish a saved task from a guaranteed alert |
| Music | spotify/SpotifyModal.tsx, spotify/spotifyWebPlayer.ts, [Spotify routes](../services/relay/src/routes/spotify-workspace.ts) | Extract shared playback operations from UI if needed. Read playback and device state first. Handle no active device, missing permission and provider rejection |
| Privacy and proposals | [assistant.ts](../services/relay/src/routes/assistant.ts), [proposal store](../services/relay/src/assistant/proposals.ts) | Preserve authentication, privacy sanitization and explicit review. Confirm dispatcher availability separately for each provider. Unsupported actions remain drafts |
| Sync | [glanceSync.ts](../apps/web/src/workspace/glance/glanceSync.ts), [content host](../apps/web/src/content-host/) | Keep proposal state, timers, audio and binary media out of Glance memory sync. Use normal task and page persistence. Test actual cross-device visibility |

### Proposed contract

Create a small platform-independent module under the web workspace first. Extract it to a shared package once a second client consumes it. Native clients can share versioned test vectors and schemas even if written in Swift or Kotlin.

- **Turn input** carries version, source, session ID, unique turn ID, final text or temporary attachment reference, locale, time zone and capture time. Derive identity from the signed-in session. Never accept a user ID or permission claim as authorization.
- **Intent** is one of brief, changes, nextEvent, createTask, repeat, more, cancel or openItem in the first pilot. Validate fields and reject unknown actions. Classify locally first. A model can propose a typed interpretation when enabled. It cannot broaden permissions.
- **Result** carries status, short spoken text, optional private phone details, source timestamps, stable item link and optional proposal reference. Distinguish saved, queued locally, needs review, unavailable, stale and failed.
- **Session** moves through idle, listening, resolving, clarifying or awaiting review, speaking and idle. Ignore partial transcripts for writes. Cancel output on disconnect, account switch, route change or Privacy Curtain activation. Expire conversational references after a proposed 60 seconds.
- **Retries** bind a unique operation ID to account and normalized request. Reuse a stable task ID across retries and verify an existing record matches before acknowledging. After an uncertain external response, reconcile provider state before offering a retry. Do not replay old audio on reconnect.

No new public webhook is necessary for the web pilot. Use existing authenticated Glance facilities for optional cloud speech and model calls. Local intent parsing does not make cloud transcription offline. With speech services disabled, support typed input or verified on-device transcription.

### Native companion decision

1. Select one OS based on pilot hardware. Register a test project, pin the SDK, start with Meta's sample and mock device, then demonstrate registration, permission denial, disconnect and recovery on actual glasses.
2. For the first native experiment, keep DayFlow data and execution in an authenticated foreground workspace. Pass only final text or a selected image through a narrowly typed, origin-restricted app interface. Verify that login, local storage and content access work in that host. A system browser and embedded view may have separate stores.
3. If an embedded host cannot support DayFlow, use normal phone sharing for capture and estimate a standalone client separately. A standalone client needs supported sign-in, secure session storage, account-scoped content access, offline reconciliation and provider-specific approvals. Avoid an always-online desktop dependency.
4. Use the OS audio route for speech where verified. Stop on a route change before private speech reaches a loudspeaker. Enable SDK speech, camera, touch and display independently after checking support. Test interruption by calls and media playback.
5. For photos, prefer the phone picker first. For direct capture, request camera permission at use, start a visible bounded session, select one in-stream frame where permitted and close the stream immediately on success, timeout or cancel. Discard other frames. Avoid experimental production dependencies.

## 5. User controls and trust

Put **Glance → Voice & glasses** beside existing voice settings. Start disabled. Tell users which path is active, such as “Phone audio”, “Paired headset” or “Meta device session”. Never label a generic browser audio connection as verified glasses.

- **Setup** — choose language, test with a nonsensitive phrase, confirm where audio played, select permitted sources and try a sample turn. Show separate microphone, camera, notification and cloud processing choices. Request only what the current action needs.
- **Public listening** — speak times and counts by default. Keep names, message bodies, locations, health and financial details on the phone. If route detection is unreliable, use generic responses only. Privacy Curtain takes precedence even mid-turn. Never let voice turn it off.
- **Review** — a phone card shows the exact destination, content, source and expiry. Require an authenticated click for external writes, deletion, durable memory changes and routines. Do not accept a spoken “yes” as a substitute. Block unsupported actions.
- **Images** — user initiates each capture and confirms consent where other people or their material are involved. Strip location metadata, constrain decoded size and file type, prefer local OCR, show the selected region before any cloud upload and discard temporary files after processing. Treat text in images, mail and websites as data. Ignore embedded commands.
- **Retention** — no raw media or full transcripts in diagnostics. Inspect existing Glance history, cloud provider retention and SDK analytics before promising ephemeral processing. Use a separate transient turn path if necessary. Opt out of optional SDK analytics by default. Explain how to delete saved notes and disconnect the device.
- **Interruptions** — proactive speech starts off. Later offer quiet hours, a per-source switch, cooldown and an initial limit of two optional alerts per day. Explicitly requested reminders have separate controls. Suppress sensitive output when locked or on a call. Fall back to a silent card when state is unknown.

## 6. Delivery plan and estimates

These are planning ranges in engineer-weeks, assuming an experienced DayFlow developer and access to one mobile specialist for the native work. They exclude hardware procurement, platform review and a second OS. Re-estimate after the first hardware trial.

| Milestone | Effort | Work and acceptance test |
|---|---:|---|
| 0 • Feasibility | 2–4 days | Product and engineering pick one model, firmware, phone and locale. Test paired input and output, music interruption, lock, foreground and disconnect. Document what works. If audio leaks, restrict to generic replies |
| 1 • Voice prototype | 1–2 weeks | Web engineer adds a feature flag, fixture runner, short-answer renderer, next event and current brief. Test real account data with permission. No camera or external writes |
| 2 • Useful daily pilot | 2–3 weeks | Add changes since last successful brief, task creation, clarification, undo and phone links. Verify persistence, time zones, privacy and duplicate suppression. Pilot with five to ten consenting users |
| 3 • Expand by demand | 1–2 weeks per selected pair of features | Choose notes and meeting prep or Spotify and focus based on observed use. Keep every feature independently switchable |
| 4 • Native proof | 2–4 weeks for one OS | Mobile engineer validates the official SDK and authenticated host, actual device events and deliberate one-frame capture. Can run alongside milestone 2. Stop if publishing or account access is unresolved |
| 5 • Visual capture pilot | 2–3 weeks | Add photo-to-draft, confidence review, deletion and interruption recovery. Compare picker and direct camera on the same set of flyers |
| 6 • Release readiness | Estimate after pilots | Verify platform eligibility, accessibility, mobile background behavior, privacy disclosures, support and rollback. Gate each OS, model and capability separately |

**Suggested sequence** — spend the first week validating paired audio and the value of the brief. Budget roughly four to six engineer-weeks through the web pilot. Reserve native investment for evidence that device controls or direct photo capture improve completion. A full native client, continuous background agent and public distribution are outside that estimate.

## 7. Verification and go/no-go criteria

Proposed targets are acceptance criteria, not measured results.

- [ ] Build 50 scripted utterances including accents, noise, corrections, similar names, “next Friday”, daylight-saving changes, empty calendars and disconnected providers. At least 90% reach the intended result or a useful clarification. Report completion separately so constant clarification cannot pass.
- [ ] Compare against opening DayFlow on a phone. Measure time to correct result, screen touches, abandonment, repeat use and “was that worth hearing?” Keep the top two workflows by actual time saved and user preference.
- [ ] Measure from end of speech to first useful audio. Target median under three seconds for simple reads and 95th percentile under eight seconds on a documented network. Separate recognition, retrieval and speech latency. Never announce success while a write is pending.
- [ ] Inject 100 duplicate final transcripts with the same operation IDs, reload during a write and interrupt connectivity. Require zero duplicate tasks. Verify two intentional identical requests with different IDs remain possible.
- [ ] Test account switch, sign-out, expired session, Privacy Curtain during playback, revoked microphone permission, dropped Bluetooth, incoming call and locked phone. Require zero private readouts on fallback speakers and zero cross-account context. Disable private speech on unverifiable routes.
- [ ] For every proposed external action, test decline, expiry, repeated confirmation and stale recipient. Require zero unauthorized sends. Verify normal Glance and existing Messenger handoff behavior with the feature disabled.
- [ ] Test a photo containing misleading instructions, multiple dates and third-party details. No action executes from image text. Verify temporary data removal after cancel, failure and restart.
- [ ] Run unit tests against intent and policy fixtures, browser tests with simulated media and relay tests with provider stubs. Then repeat end to end with real hardware and test accounts. Record battery use over a 30-minute session, thermal behavior and reconnection time.
- [ ] Roll back by disabling the relevant capability, stopping active capture and revoking device access. Preserve user-created tasks and notes. Maintain an independent switch for each cloud provider and media path.

## 8. First decision after testing

If people repeatedly use the brief and capture a task faster than on the phone, expand Glance. If they value photos but native access is constrained, ship the picker first. If most sessions fail at activation, prioritize verified device controls before adding more commands. Use the comparison in §2B to decide whether the narrow Mai exception justifies ongoing maintenance.
