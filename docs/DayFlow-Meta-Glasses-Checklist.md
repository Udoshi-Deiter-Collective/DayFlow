# DayFlow on Meta Glasses — Execution Checklist

Derived from [DayFlow-Meta-Glasses-Plan.md](DayFlow-Meta-Glasses-Plan.md) • Reviewed 2026-12-25; open points are unticked with the reason • Scope: Full Web + Relay (P0–P3) + Synthetic Mai Pilot Seam + Policy Amendments

---

## 1. Policy, Governance & CI Guardrails (DF-172 / ADR-0015 / ADR-0016)

- [x] Record **ADR-0016** in `docs/adr/README.md` authorizing a narrow, isolated, opt-in Glance command channel pilot for one paired wearer and one dedicated conversation, keeping general inbox, unrelated threads, contact discovery, group monitoring, historical import, session-cookie collection, and Matrix bridging permanently out of scope
- [x] Record pilot metadata in ADR-0016: owner (`S. Udoshi`), start (`2026-12-25`), end date (`2027-03-25`), permitted participants (5–10 consenting internal users), and stop conditions
- [x] Align **ADR-0015 decision 8** with ADR-0016
- [x] Align **PRD Amendment A3** (`docs/DayFlow-PRD.md`): revision history, §13.9 ADR table, §15.5 Outside networks, §18.1 non-mergeable boundary note, and Appendix A.7 `DF-172`
- [x] Align `docs/CONTRIBUTING.md` §1 row 4 with ADR-0016 boundary note
- [x] Align `docs/DayFlow-Messenger-Plan.md` Phase 7 with ADR-0016 and DF-172 CI guard
- [x] Add mechanical DF-172 CI guard `scripts/check-no-bridges.mjs` + unit tests `scripts/check-no-bridges.test.mjs` blocking bridge packages, session-cookie scrapers, external messaging credentials, and browser extensions for every site (known names and forms only)
- [x] Wire `security:bridges` into `package.json`, `scripts/ci-local.mjs`, and `.github/workflows/ci.yml`

---

## 2. Core Wearable Contract, Allowlisted Intent Parser & Renderer

- [x] Create platform-independent wearable module under `apps/web/src/workspace/glance/wearable/` (lazy-loaded from `GlanceDrawer` so initial bundle stays within `perf-budgets.json`)
- [x] Define versioned Turn Input schema (`version`, `source`, `sessionId`, `turnId`, `operationId`, `text`, `attachmentRef`, `locale`, `timeZone`, `capturedAtMs`, `isFinal`) — derive identity exclusively from authenticated session, rejecting untrusted identity/permission claims
- [ ] Define allowlisted intents (P0: `brief`, `changes`, `nextEvent`, `createTask`, `repeat`, `more`, `cancel`, `openItem`, `stop`, `undo`; P1: `saveNote`, `meetingPrep`, `explainPriority`, `scopeFilter`, `spotifyControl`, `spotifyStatus`, `focusTimer`; P2: `photoEventDraft`, `photoActionItems`, `readNextStep`, `runningLateDraft`; P3: `watchNextMeeting`, `displayCard`) — **Open:** `scopeFilter` and `watchNextMeeting` were removed: nothing carried them out
- [x] Reject unknown actions and never pass untrusted text directly to `executeGlanceActions`
- [x] Implement local deterministic intent classifier first (`wearableIntentParser.ts`, works 100% offline with cloud speech & models disabled)
- [x] Implement session state machine (`idle → listening → resolving → clarifying | awaiting_review → speaking → idle`) ignoring partial transcripts for writes, cancelling immediately on disconnect/account switch/route change/Privacy Curtain, expiring references after 60s, prioritizing `"stop"`, `"repeat"`, `"more"`, `"open on phone"`, and ensuring bare `"yes"` never approves stale/ambiguous choices
- [x] Implement concise speech renderer (`wearableSpeechRenderer.ts`, ≤ 25 words target per turn, useful fact first, at most one next step, stripped of markdown)
- [x] Enforce Public Listening redaction by default (speak times and counts only on unverified routes or public listening mode; keep titles, names, locations, health, and finance on the phone)

---

## 3. P0 Workflows (Web Pilot Core)

- [x] **P0 · Brief (`"Give me my Glance."`)** — structured brief from authorized scenario/ranking with source timestamps, provenance, concise speech + phone detail card
- [ ] **P0 · Changes (`"What changed since lunch?"` / `"What changed?"`)** — comparable source snapshots (`wearableCheckpoints.ts`), account-scoped spoken checkpoint persisted only after successful delivery, honest first-use baseline announcement, independent visual unread markers — **Open:** works for "What changed?"; "since lunch" is not looked up, the answer names the time it compares with
- [x] **P0 · Next Event (`"When am I due next?"`)** — local time + countdown, overlap detection via `glanceMeetingPrep.ts`, public-safe title suppression by default, unavailable vs empty calendar distinction, overlapping-event clarification with calendar signature revalidation
- [x] **P0 · Task Capture (`"Remind me five minutes before to bring the prototype."` / `"Remind me tomorrow at nine to call the printer."`)** — time zone + DST-safe date/time resolution, ambiguous-hour clarification, deterministic idempotent task IDs bound to `(accountScope, operationId)`, shared `TasksStore` write + persisted read-back before acknowledging, honest fixed-reminder labeling, undo, reload survival, phone `openItem` link, and `Notification.permission` distinction

---

## 4. P1 Workflows (Expansion)

- [x] **P1 · Capture an Idea (`"Save a note for the studio project."`)** — lazy-loaded Notebook writer (`glanceNotebookWrite.ts`), `[Voice & glasses]` source label, multi-project disambiguation, open-on-phone link
- [x] **P1 · Prepare While Walking (`"Give me thirty seconds on my next meeting."`)** — reuses `buildMeetingPrepDossier` with explicit opt-in gate (`meetingPrepMailOptIn`) before reading related mail; states unresolved item + question + phone links
- [ ] **P1 · Understand a Priority (`"Why did that move up?"` / `"Only show work"`)** — explains actual salience/deadline drivers (`whySummary` / due date) and supports temporary next-turn scope filter — **Open:** only the first item of the board can be explained; "Only show work" was removed
- [x] **P1 · Spotify Connect (`"Pause Spotify."` / `"What's playing?"`)** — extracted shared helper (`wearableSpotify.ts`) checking playback & active Connect device first, clarifying multi-device ambiguity without silent transfer, never claiming glasses are a Connect endpoint
- [ ] **P1 · Stay Focused (`"Give me 20 minutes of focus."`)** — local focus timer suppressing optional spoken updates while leaving system Do Not Disturb unchanged — **Open:** the timer works; it holds back no updates and no longer says so

---

## 5. P2 & P3 Workflows (Visual Capture, Drafts, Watcher & Display)

- [ ] **P2 · Photo Picker & EXIF Sanitization (`wearablePhoto.ts`)** — MIME/size/dimension validation, canvas EXIF/GPS stripping, deterministic temporary buffer/object-URL cleanup (`TemporaryPhotoBufferPool`), extracted text default with optional original persistence — **Open:** the picker and EXIF removal work; no text is read from the photo, the person types it, and the original is never kept
- [x] **P2 · Prompt-Injection Defense** — untrusted OCR/image text sanitization (`sanitizeUntrustedExtractedText`) stripping embedded directives so zero actions auto-execute from image text
- [ ] **P2 · Flyer to Calendar Draft (`"Save this event."`)** — title/date/time/venue extraction with multi-date/missing-field uncertainty flags and click-required phone review card — **Open:** the draft is shown to copy; it does not open in the calendar
- [x] **P2 · Whiteboard Action Items (`"Pull out my action items."`)** — candidate task extraction with supporting text and explicit user checkbox selection on phone
- [x] **P2 · Step-by-Step Reading (`"Read the next step."`)** — numbered step reader supporting `next`, `back`, `repeat`, and honest illegible-text reporting
- [ ] **P2 · Running-Late Draft (`"Tell them I'm running late."`)** — attendee resolution, click-required phone approval card showing provider, recipients, message, and expiry; unsupported providers remain draft-only — **Open:** the draft is shown to copy; it does not open in a mail or chat composer, and names no provider or expiry
- [ ] **P3 · Meeting-Change Watcher (`"Only tell me if my next meeting changes."`)** — time-limited watch deduplicated per change signature, respecting quiet hours and 2/day cap, auto-expiring at meeting start — **Open:** removed: nothing ever checked the meeting
- [x] **P3 · Glanceable Display Card (`"Show the next two things."`)** — high-contrast 1–2 item card with local time + short label and equivalent speech/phone output

---

## 6. Direct Mai Pilot Seam (Synthetic / Fixture-Only In-Repo)

- [x] **Pairing & Capability Manager (`maiAdapter.ts`)** — one-use pairing code bound to authenticated account, short-lived revocable capability token, connected-device listing with last use and Disconnect/Revoke
- [x] **Origin-Checked Extension Channel Seam** — pinned upstream seam `c02ce8e5511d066ab6663fa1d7ef90a1b6b166ea`, `AI_CHAT` only (`AI_VISION`/`AI_TTS` disabled by default), origin-checked, zero Messenger cookies/tokens/credentials
- [x] **Strict Adapter Guards** — verifies exact conversation, sender, and participant set; drops outgoing, pre-pairing, stale (> 60s), repeated, or oversized messages; halts live processing on unreliable identity/message ID; reports unavailable without saving when workspace is closed
- [x] **Restricted Channel Permissions** — generic status, next-event countdown, and click-confirmed task drafts only (never auto-commits tasks)
- [ ] **30-Request Synthetic Comparison Harness (`runSyntheticMaiComparison`)** — verified 30/30 destination accuracy, 30/30 audible replies, 0 wrong-thread replies, 0 unintended writes, 0 duplicate drafts — **Open:** the harness runs, but its destination, wrong-thread and duplicate counts could not fail and were removed; whether replies are audible is unmeasured

---

## 7. User Controls, Route Safety & Trust (`Glance → Voice & glasses`)

- [x] Lazy-loaded `GlanceWearablePanel.tsx` + entry beside Persona & Voice in `GlanceMemoryPanel.tsx` (disabled by default)
- [ ] Honest active-path label (`Phone audio`, `Paired headset`, `Meta device session`, `Synthetic Mai pilot`) — never labels generic browser audio as verified Meta glasses — **Open:** no `Meta device session` exists; not tried with a real headset
- [ ] Guided setup checks: language, nonsensitive test phrase, route confirmation, source permissions, sample turns — **Open:** there is a test sound and a headset confirmation; no language choice (English only), source permissions or guided sample turns
- [ ] Independent per-capability kill switches (master, cloud speech, meeting-prep mail opt-in, photo capture, proactive watcher, synthetic Mai seam) — **Open:** all but the proactive watcher, which was removed
- [x] Browser audio route monitor (`wearableStore.ts`) cancelling private speech immediately on `devicechange`
- [x] Privacy Curtain precedence enforced mid-turn and against voice toggle attempts
- [x] Sync isolation verified: wearable settings, checkpoints, timers, proposals, pairing tokens, and media never enter `glanceSync.ts`

---

## 8. Verification Suite & Release Gates

- [ ] **50-Utterance Scripted Fixture Suite (`wearableFixtures50.test.ts`)** — ≥ 90% pass overall, ≥ 80% direct completion asserted separately, ≤ 25 words per turn — **Open:** replaced by `wearableUtterances.test.ts`: 50 exact answers with the stored tasks; it is a list of known sentences, not a success rate
- [x] **100-Duplicate Idempotency & Fault-Injection Suite (`wearableWorkflows.test.ts`)** — 0 duplicates across 100 identical `operationId`s; 2 distinct `operationId`s succeed; partial transcripts & failed writes never claim success
- [x] **Privacy, Route & Interruption Suite (`wearableSafetyAndPhoto.test.ts`)** — zero private leaks on unverified routes, zero cross-account leaks on account switch, Privacy Curtain honored
- [x] **External Action & Proposal Safety Suite** — spoken `"yes"` rejected, click-only phone approval enforced, zero unauthorized sends
- [x] **Image Prompt-Injection & Cleanup Suite (`wearableSafetyAndPhoto.test.ts`)** — 0 actions executed from hostile flyer text, temp buffer pool purged deterministically
- [ ] **Synthetic Mai Seam Suite (`maiAdapter.test.ts`)** — all drop guards + 30-request comparison benchmark green — **Open:** the drop guards are tested; the 30-request comparison is no benchmark, see section 6
- [ ] **Repo CI Gates** — `biome check`, `typecheck`, `boundaries`, `boundaries:core-purity`, `check:actions`, `test` (all 302 files), `build`, `test:perf`, `test:bundle`, `tokens:check`, `validate:palette`, `security:deps`, `security:licenses`, `security:bridges`, `security:workflows` all green — **Open:** to be run again on the final branch; the number of files was out of date
