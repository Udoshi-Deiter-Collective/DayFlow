# Youth-media attention platforms as WidgetHub connectors

**Researched:** 2026-12-14
**Mode:** Feasibility (per-platform verdict) + ecosystem
**Question:** What can a consumer personal dashboard legitimately read about a user's OWN account and attention/consumption via official APIs, as of late 2026?
**Overall confidence:** HIGH on API surfaces (official docs for all five), MEDIUM on export-file retention windows, MEDIUM on the YouTube-ToS-vs-WidgetHub-retention legal reading.

---

## Verdict table

| Platform | Verdict | Live-API read surface | Auth | Approval friction | Cost | Confidence |
|---|---|---|---|---|:-:|:-:|
| **YouTube** | **Tier B candidate** — the only genuine live-API win | Own channel stats, subscription list + "has new content" flag, **liked videos with timestamps** (≤5,000) | OAuth 2.0, `youtube.readonly` (Google-classified *sensitive*) | Google OAuth verification: brand, scope justification, demo video; **annual re-verification**. Quota extension needs a compliance audit naming a legal entity | 🟡 | HIGH |
| **TikTok** | **Tier B candidate, thin** — stat-only; no consumption data | `follower_count`, `following_count`, `likes_count` (received), `video_count`, profile fields, own public videos | OAuth 2.0 (Login Kit), scopes `user.info.basic`/`user.info.profile`/`user.info.stats`/`video.list` | Sandbox → App Review with end-to-end demo video (≤5 videos, 50 MB each); **days to ~2 weeks**; Business Center + business verification for higher-volume production | 🟡 | HIGH |
| **Instagram** | **Confirmed infeasible (live API)** — export-fallback only | **Nothing for personal accounts.** Professional accounts get own-content performance only; zero consumption | n/a (professional-account gate) | n/a — no approval path exists for personal accounts | — | HIGH |
| **Facebook** | **Confirmed infeasible** — keep in Tier C, updated reasoning | Profile attributes only (`user_birthday`, `user_friends`, `user_link`, …). `user_posts`/`user_likes` exist but their **allowed usage excludes a personal dashboard** | OAuth 2.0 | Advanced Access requires App Review **+ Business Verification** (verified business entity) | 🟡 | HIGH |
| **Snapchat** | **Categorically infeasible** — keep in Tier C | Display name, external ID, Bitmoji avatar. Nothing else, by explicit policy | OAuth 2.0 (Login Kit) | App Review — irrelevant, no data to request | — | HIGH |
| **iOS Screen Time** | **Infeasible as a Signal source**; narrow boolean path viable | Durations are **sandbox-locked** and cannot leave the report extension. `DeviceActivityMonitor` threshold *events* can | Apple **Family Controls (Distribution) entitlement**, approved per bundle ID | Apple entitlement request with privacy justification; per-bundle-ID, not instant | 🟢 | HIGH |
| **Android usage stats** | **Feasible (M3, Android-only)** — real numeric durations | Per-package foreground time via `UsageStatsManager.queryUsageStats` | `PACKAGE_USAGE_STATS` special access, granted in Settings (not a runtime permission) | Play User Data policy: in-app disclosure, consent, privacy policy, Data safety declaration | 🟢 | HIGH |
| **Export files (all platforms)** | **Viable degraded path — build ONE connector, not five** | TikTok: full watch history. YouTube: full watch history. Instagram: ~6–13 d of viewing. Snapchat: snap/chat/login history | `fetchedVia: 'manual'` (or OAuth to Drive/Dropbox for Takeout) | None — user-initiated | 🟢 | MEDIUM |

**Net PRD §15.3 amendment:** Instagram and Facebook stay in Tier C with *better* reasoning (not "hostile terms" — **no personal-account API exists at all**, and Meta's permission allowed-usage clauses structurally exclude a dashboard). Snapchat joins Tier C. **YouTube moves to Tier B.** TikTok moves to Tier B with a scope-limited, stat-only charter. A new **"personal data export" connector** enters Tier B as the only honest route to actual attention data.

---

## The finding that should drive the decision

**The attention signals WidgetHub actually wants are precisely the ones no platform exposes; the signals the platforms do expose are precisely the ones WidgetHub's own product thesis refuses.**

- Wanted: *time spent*, *watch volume vs. your baseline*, *consumption drift*. Available live via API: **none of it, on any of the five platforms.**
- Available: follower counts, following counts, likes received, subscriber counts. These are **vanity metrics with no decision attached**. They pass the comparator rule mechanically ("followers vs. 4-week median") but fail the product's real gate — *"does it need me?"* — and they are the exact numbers PRD §21.4 refuses to turn into engagement mechanics.

A board that tells a 16-year-old their follower count moved is the feed logic WidgetHub exists to replace, wearing a stat tile. A board that tells them *"you watched 4.1 h of short-form yesterday against a 1.8 h personal median"* is the product's thesis applied to the most attention-expensive surface in their life — **and that number is only reachable through export files or Android usage stats.**

Recommendation: **charter the youth-media area as a consumption-awareness area, sourced from exports and OS usage stats, with live APIs used only for the small set of genuinely actionable items (new uploads from subscribed creators).** Do not ship follower-count widgets.

---

## Per-platform detail

### YouTube — Tier B candidate (HIGH confidence)

**API:** YouTube Data API v3. OAuth 2.0 with `https://www.googleapis.com/auth/youtube.readonly`. Google classifies **every** YouTube scope as sensitive, read-only included, so an unverified app shows the "Google hasn't verified this app" interstitial and is hard-blocked for Advanced Protection / restrictive Workspace accounts.

**Quota (changed 1 June 2026 — verify against training data, this is new):** Google moved to a granular quota system. Projects now get *"a default quota allocation of 100 `search.list` calls, 100 `videos.insert` calls, and 10,000 units per day combined for all other endpoints."* `search.list` previously cost 100 units from the shared 10,000 pool (Nov 2014 → June 2026) and now costs 1 unit but lives in its own 100-call/day bucket. The endpoints WidgetHub needs cost **1 unit each**: `channels.list`, `subscriptions.list`, `playlistItems.list`, `videos.list`. Pagination incurs the full cost per page. Failed requests still cost ≥1. Quotas reset at midnight Pacific.

**→ WidgetHub never needs `search.list`.** The 10,000-unit bucket is ample: a 15-minute poll of subscriptions + liked-videos head is ~4 units/cycle ≈ 400 units/day/user — but the quota is **per Cloud project, not per user**, so this is the Strava-shaped binding constraint: ~25 users at a 15-min cadence, or ~2,400 users at one poll/day. Per-user fetch scheduling is mandatory from day one, and a quota extension (compliance audit, legal-entity details, demo account credentials, privacy-policy screenshots, per-endpoint justification) is on the critical path before any real user count.

**Readable (verified):**

| What | Endpoint | Notes |
|---|---|---|
| Own channel statistics | `channels.list(mine=true, part=statistics)` | For a non-creator these are ~0. Low value. |
| Liked-videos playlist | `playlistItems.list(playlistId="LL")` | `contentDetails.relatedPlaylists.likes` is *"Populated with `LL` only for the channel owner."* Capped at the playlist's **5,000 most recent** items. Each item carries `snippet.publishedAt` = **when the video was added, i.e. when it was liked**. This is the one real temporal attention signal YouTube gives up. |
| Liked videos (alt) | `videos.list(myRating=like)` | Requires OAuth. `maxResults` 1–50. **Pagination stops at 1,000** even if `pageInfo.totalResults` is higher. Strictly worse than `LL` for history depth. |
| Subscriptions | `subscriptions.list(mine=true, part=snippet,contentDetails)` | `contentDetails.totalItemCount` = approximate item count. **`contentDetails.newItemCount` returns only `0` or `1` for `mine=true`** — a boolean "new content available", *not* a count. Design widgets accordingly. |
| Subscription cadence | diff `uploads` playlist per channel | The only way to get an actual *count* of new uploads. Costs 1 unit per channel per poll — expensive at 100+ subscriptions. |

**Not readable (confirmed, long-standing):** **Watch history and Watch Later.** `contentDetails.relatedPlaylists` now documents only `likes` and `uploads`. The `watchHistory`/`watchLater` playlists stopped being exposed in **September 2016**; `playlistItems.list` returns `403 watchHistoryNotAccessible`. `activities.list` is deprecated. There is no OAuth scope, no partner tier, and no approval that restores watch history. Treat as permanently closed.

**The binding constraint is not the API, it's the ToS.** YouTube API Services Developer Policies §III.E: API Clients *"may store all other types of Authorized Data … for as long as is necessary for the purposes of the specific consent granted by an active user and for no longer than **30 calendar days**. After 30 calendar days, the API Client must either delete or refresh the stored data."* Non-Authorized Data: *"not longer than 30 calendar days"* — explicitly including channel subscriber counts.

This collides head-on with WH-001 (signals are append-only, immutable, retained, sole source of truth) and with baselines that need ≥4 weeks of history. Two carve-outs make it workable:

1. **Statistical endpoints + derived metrics may be stored up to 36 calendar months** — *"metrics (e.g., views, likes, subs count, comment counts) from statistical endpoints"* and derived metrics based on retrieved data. **But only after accepting the derived-metrics amendment** (YouTube's amendment-acceptance form → *"Section 5: Use Cases, API Integration, and Feature Implementation"* → *"Analytics & Reporting"*). Acceptable categories include *"custom channel scores/ratios (weighted formulas, not raw data relabeling)."* A weekly like-count against a personal median plausibly qualifies; **this must be confirmed by counsel, not by a researcher.**
2. **Titles, creator names, descriptions, and comment text must still be refreshed or deleted every 30 days** regardless.

Also: *"Do not aggregate API Data except that you may only aggregate API Data relating to YouTube channels that are under the same content owner."* Aggregating across a user's subscriptions is a live question.

**Normative connector design implied:**
- Retention class: `value.text` / `value.ref` fields (titles, channel names) get a **hard 30-day TTL** — set `ttlSeconds: 2592000` on those signals. This is the first connector where `ttlSeconds` is non-null for policy reasons rather than hygiene.
- Counts/derived weekly aggregates get long retention, **gated on the derived-metrics amendment being accepted**.
- Authorization must be re-verified every 30 days; revocation → `stalled` + reconnect action (already a certification requirement).
- Path: **relay**. Justification for the §15.1 write-up: confidential client for refresh-token custody; and the per-project quota requires centralized per-user fetch scheduling that a device-direct client cannot coordinate.

---

### TikTok — Tier B candidate, scope-limited and thin (HIGH confidence)

**API:** Display API via Login Kit, OAuth 2.0. Scopes, verbatim from the scopes reference:

| Scope | Grants |
|---|---|
| `user.info.basic` | *"Read a user's profile info (open id, avatar, display name…)"* |
| `user.info.profile` | Bio description, profile links, verification status |
| `user.info.stats` | *"Read access to a user's statistical data, such as likes count, follower count, following count, and video count"* |
| `video.list` | *"Read a user's public videos on TikTok"* |
| `video.publish` | Posting — out of scope for WidgetHub |
| `portability.{all,activity,postsandprofile,directmessages}.{single,ongoing}` | Data Portability API — see below |

**Rate limits (official rate-limit page, last updated 30 November 2026):** `/v2/user/info/` **600**, `/v2/video/list/` **600**, `/v2/video/query/` **600** — one-minute sliding window, `HTTP 429` + `rate_limit_exceeded` on breach. Limits increase on request/approval. Generous; not a binding constraint.

**Approval friction (concrete):** Register app → **sandbox environment required** for first-time approval → App Review with **at least one demo video showing the complete end-to-end flow** (max 5 videos, 50 MB each; must show the UI and interactions; for web apps the domain shown must match the submitted URL; for mobile the video must start with the app being opened). **Several days to two weeks.** Business Center onboarding and business verification are required for higher-volume production access. Named rejection causes: website is a landing/login page, privacy policy and terms not visible on it, demo video skips a requested scope, **requesting scopes the app does not demonstrably use**. `user.info.stats` is approved separately from `user.info.basic`, and **users who authorized before it was granted must re-authorize** — a live migration hazard.

**Not readable — no scope exists:** watch history, liked-videos list, favorites, following feed, search history, time spent. Confirmed against the full scopes reference. The `likes_count` in `user.info.stats` is **likes received on your content**, not likes you gave.

**The consumer problem.** For a pure consumer who has never posted, `video.list` returns empty and `video_count` is 0. The only non-zero fields are `following_count` and `follower_count`. So the *entire* readable surface for WidgetHub's actual target user is two counts, one of which is a vanity metric. This is why the verdict is "thin": technically approvable, substantively close to empty.

**TikTok Data Portability API — the watch-history path, and why it doesn't work for us.** Scopes `portability.activity.single` / `portability.activity.ongoing` would deliver activity data including browsing history. But: *"available to qualified applicants globally"* while *"currently only covers data for TikTok users in the EEA and UK."* Qualification requires a well-defined use case per scope, **operating in EEA/UK serving those users and being able to distinguish them**, high-fidelity UX mockups, and passing a **privacy and security review**. For a US-first product this is not a v1 path. Record it as a **future EU-only connector** and revisit if TikTok broadens coverage (they state they are working to).

---

### Instagram — confirmed infeasible for live API (HIGH confidence)

**The PRD's Tier C placement is correct; the stated reason is wrong and should be replaced.** It is not "hostile and unstable terms." It is that **no API for personal Instagram accounts exists at all.**

- **Instagram Basic Display API shut down 4 December 2024.** It was the only official route to personal-account data.
- Its replacements — Instagram API with **Unified Login**, with **Instagram Login**, and with **Facebook Login** — are professional-only. Official overview, verbatim: *"The Instagram Platform is a collection of APIs that allows your app to access data for **Instagram professional accounts**, including business and creator accounts"* and *"To use the APIs, your app users must have an Instagram professional account."*
- Rate limits, for completeness: standard endpoints are *"Calls within 24 hours = 4800 × Number of Impressions"* — i.e. the ceiling scales with the account's own content views, which for a small account is near zero. Even the professional path is rate-starved for a low-engagement user.

**The "just convert to Creator" escape hatch does not help.** Converting is free and reversible, but what it unlocks is **own-content performance**: `views`, `viewers`, `profile_views`, stored *"for up to 90 days"*, with *"some metrics … not available on Instagram accounts with fewer than 100 followers."* There is **nothing** about the user's own consumption of other people's content. Asking a 16-year-old to convert their personal account to a Creator account so a dashboard can show them their profile-view count is a bad trade we should not offer.

**Export fallback exists but is weak.** Meta's export contains `posts_viewed.json` and `videos_watched.json`. However the viewing-history retention window is short: the in-app Watch History surface holds roughly the last 30 days of Reels, while **data exports have been reported to contain only ~6–13 days, with gaps** (MEDIUM confidence — no officially documented retention policy exists). Photos, carousels, and static posts scrolled past are not recorded anywhere retrievable. A monthly export cadence would therefore produce a **gappy, unrepresentative** series — which under WidgetHub's rules must carry `confidence < 1` and would be too sparse to baseline honestly.

**Verdict: keep Instagram in Tier C for live API.** Include `videos_watched.json` / `posts_viewed.json` in the generic export connector's normalizer set, flagged as low-confidence and explicitly non-baselineable until the retention window is measured empirically.

---

### Facebook — confirmed infeasible, with a sharper reason (HIGH confidence)

The current permissions reference enumerates these `user_*` permissions: `user_age_range`, `user_birthday`, `user_friends`, `user_gender`, `user_hometown`, `user_likes`, `user_link`, `user_location`. These are **profile attributes, not activity** (MEDIUM confidence that `user_photos`/`user_videos` are absent from the reference rather than merely unrendered in the fetched page).

`GET /{user-id}/posts` is still documented in **v27.0** and still requires `user_posts`, with the limitation *"This endpoint will only return Posts created on the app user's Timeline and Posts in which the app user has been tagged."* **But Graph API v14.0 narrowed its allowed usage to exactly two purposes:**

1. *"Enable people to create physical or digital books or albums of their timelines, and to share memories from their timeline on Facebook or on other social apps."*
2. *"Allow parental access controls and monitoring apps to analyze a post's content to detect potential risk to safety or wellbeing for people under 18 years old, as used solely by parents and guardians for under 18 year old dependents and limited to youth social media analysis as presented in the app's user interface."*

**A personal dashboard is neither a photo-book service nor a parental-monitoring app.** App Review would reject on allowed-usage grounds, not on quality grounds. `user_likes` was narrowed the same way (content personalization + parental monitoring). There is no approvable configuration in which WidgetHub reads a user's Facebook posting activity.

**Additional gates:** Advanced Access requires App Review **and Business Verification** — *"Apps requesting Advanced Access must be connected to a verified business"* — so a registered business entity is mandatory. Non-admin users cannot authenticate at all until Advanced Access is approved for every needed permission.

**Rate limits, for the record:** user-level limits are undisclosed (*"Due to privacy concerns, we do not reveal actual call count values for users"*), tracked over a rolling one-hour window, and **a single user's quota is shared across all apps they use**. App-level: *"Calls within one hour = 200 × Number of Users"* (unique DAU, with weekly/monthly substitution during low engagement), surfaced in `X-App-Usage`.

**Verdict: Tier C confirmed.** Amend the reason from "hostile and unstable terms" to "permission allowed-usage clauses structurally exclude a personal dashboard; no consumption data exists at any access level."

---

### Snapchat — categorically infeasible (HIGH confidence)

Login Kit exposes exactly four scopes: `user.display_name`, `user.external_id`, `user.bitmoji.avatar`, and `camkit_lens_push_to_device` (Camera Kit apps only). Official overview, verbatim: Login Kit *"does not provide access to personal user data, such as private messages, shared content or contacts."* No snaps, no stories, no streaks, no friends list, no usage, no activity. There is no email or real name either.

Snap's developer platform is an **identity and creative-sharing** platform, not a data platform. There is nothing to connect. This is the cleanest "no" of the five and should be recorded in Tier C so it is not revisited.

**Export fallback:** Snapchat "My Data" (Settings → Privacy Controls → My Data, with the **Export JSON Files** toggle on) yields `snap_history.json` (every snap sent and received, with counterparty username, timestamp, media type), `saved_chat_history.json`, `talk_history.json` (voice/video call logs), `login_history.json`, `search_history.json`, `friends.json`, `ranking.json`, `location_history.json`, `memories_history.json`. **Screen time is not included.** Delivery is a manually requested, emailed download link — no scheduling, no automation. Degraded path only, and the lowest-value of the four exports.

---

## Widget concepts

All concepts below use only the nine forms, carry a named comparator per §8.3, and avoid banned constructions (no pie/donut, no dual-axis, no value-ramp on nominal categories). Each notes its retention class because YouTube's 30-day cap makes that load-bearing.

### YouTube (live API)

**1. "Creators with something new" — status list**
`subscriptions.list(mine=true, part=contentDetails)`, rows where `newItemCount == 1`, capped at 5 rows with count-and-expand overflow.
- *Reader's job:* "What needs me?"
- *Comparator:* count of channels-with-new against the user's own typical daily count (baseline band in the detail view).
- *Honesty constraint:* `newItemCount` is boolean, so each row reads "new uploads", never "3 new uploads". A true count requires per-channel `uploads` playlist diffing at 1 unit/channel/poll — specify as a later optimization, not v1.
- *Retention:* channel names are `value.text` → `ttlSeconds: 2592000` (30 d).
- *Why this one earns its place:* it is the only youth-media widget on this list with an actual decision attached. It replaces opening the app to check.

**2. "Liking rhythm" — baseline band**
Weekly count of items added to `LL`, derived from `snippet.publishedAt`, against the personal 4-week median envelope.
- *Reader's job:* "Is this week normal?" — the product's signature form.
- *Comparator:* personal baseline IQR envelope (structural to the form).
- *Retention:* the weekly counts are derived metrics → long retention, **gated on accepting the derived-metrics amendment**. Raw video titles are not stored.
- *Caveat to surface in the Why overlay:* likes are a sparse proxy for watching, not watching itself. Confidence should be < 1.

**3. "Likes this week" — stat tile**
Current week's like count, signed delta vs. the named prior 4-week median, 12-point sparkline of weekly counts.
- *Comparator:* named period ("vs. your 4-week median") — satisfies §8.3 directly.
- Lower-ceremony sibling of #2; ships first, upgrades to the band once ≥4 weeks of history exist (the warming→active transition of §6.4).

**4. "Liking pattern across the week" — heat grid**
Day × hour cells of `LL` additions over 4 weeks, one hue light→dark.
- *Reader's job:* "What's the pattern across a cycle?"
- *Comparator:* the cycle itself is the comparator; the detail view pairs it with #2's band.
- *Value:* this is where a late-night consumption pattern becomes visible without moralizing about it — descriptive display, consistent with §18.4's posture elsewhere.

**Explicitly not recommended:** subscriber-count and view-count stat tiles for the user's own channel. For non-creators they are zero; for creators they are the vanity metrics PRD §21.4 refuses.

### TikTok (live API)

**5. "Accounts you follow" — stat tile**
`following_count` from `user.info.stats`, signed delta vs. 30 days ago, sparkline.
- *Comparator:* named prior period.
- *Rationale:* following-count growth is the one TikTok number that reflects *the user's own choices* rather than other people's reactions to them. It is weak, but it is honest.
- *Retention:* plain counts, no platform-imposed cap.

**6. (Conditional, creators only) "Posts since your last look" — status list**
`video.list` diffed against `ingestedAt` of the last view. Only populates for users who post; degrades to the empty state for consumers, which is the common case.

**Explicitly not recommended:** `follower_count` and `likes_count` tiles. These are reaction metrics. Shipping them makes WidgetHub a notification surface for social validation — the precise failure mode the product is defined against.

### Consumption-awareness (export + Android usage stats) — the concepts actually worth building

**7. "Short-form time yesterday" — baseline band**
Daily foreground minutes for TikTok/Instagram/YouTube from Android `UsageStatsManager`, against the personal baseline envelope.
- *Reader's job:* "Is today normal?"
- *Comparator:* personal baseline envelope.
- *This is the widget the mandate is actually asking for.* Android-only; see the degradation ladder below.

**8. "Where the hours went" — flow / stream**
Weekly screen-time allocation across ≤7 app classes, then "Other".
- *Reader's job:* "Where did the quantity go?"
- *Comparator:* prior week, shown as a paired small multiple (never a dual axis).
- *Source:* Android usage stats, or TikTok/YouTube export watch histories with duration estimated from video metadata (`confidence < 1`, rendered as a forecast-class visual per §8.7).

**9. "Videos watched vs. your median" — stat tile → baseline band**
Count of entries in TikTok `Video Browsing History` or YouTube `watch-history.json` per day.
- *Comparator:* personal 4-week median.
- *Honest limitation:* refresh cadence is the export cadence (see below), so `observedAt` is historically accurate but `ingestedAt` lags by days-to-weeks. The §6.3 distinction does exactly the right thing here — analytics stay correct, "what's new since I last looked" correctly reports nothing new. **This connector is a good stress test of the envelope.**

---

## OS screen-time path

Assessed explicitly, as directed. **This path is real on Android and effectively closed on iOS** — and that asymmetry is an architectural fact, not a scheduling detail.

### iOS — durations cannot become Signals

Apple's Screen Time frameworks (`FamilyControls`, `DeviceActivity`, `ManagedSettings`) require the **Family Controls (Distribution) entitlement**, requested from Apple with a privacy justification covering why each capability is needed, how data is handled, and what leaves the device. It is **approved per bundle ID** — an app with three extensions needs four separate approvals, and approvals are not instant, so they should be filed before writing code.

The decisive constraint: `DeviceActivityReport` extensions **do** receive real usage data including `totalActivityDuration` per app, **but the report renders into a system-hosted view and the extension cannot send data out.** The sandbox *"prevents your extension from making network requests or moving sensitive content outside the extension's address space."* Writing to a shared App Group from the report extension **throws** on device. Apple's position is explicit: *"Moving Device Activity data outside of your extension's sandbox is not possible in order to preserve the user's privacy."* Apps are selected via `FamilyActivityPicker`, which returns **opaque tokens, not bundle identifiers**, so even the identity of the measured app is unavailable to the host.

**Consequence for WidgetHub:** there is no path by which iOS screen-time durations become `Signal` values. They cannot be baselined, cannot be scored by the salience engine, cannot carry a comparator, and cannot be rendered in the nine forms. The only possible artifact is an **embedded, Apple-rendered, opaque view** — which violates ADR-0009's closed form set, WH-020, and the determinism requirement simultaneously. **Do not ship it.** Shipping an un-scoreable black box on the board would be the first widget that cannot explain itself in the Why overlay, and that is a load-bearing refusal.

**The one honest iOS path:** `DeviceActivityMonitor` threshold callbacks. The system invokes the monitor extension when a configured usage threshold is crossed, and that *event* can be recorded. This yields booleans and threshold-crossing counts — `{ kind: 'bool' }` or a scalar count of crossings — never durations. A widget like *"crossed your 2-hour short-form threshold at 19:40 — 4th time in 7 days"* is buildable, scoreable, comparable against a personal baseline of crossings-per-week, and renders as a **status list** or a **stat tile**. It is a genuinely useful degraded form. Specify the threshold as user-set during onboarding, not inferred.

### Android — the real path

`UsageStatsManager.queryUsageStats` reports per-package foreground time. It requires `PACKAGE_USAGE_STATS`, which **is not a runtime permission** — the user must grant it explicitly in Settings, which is a meaningful onboarding friction (a deep-link + explainer screen is mandatory, not optional). As of November 2026 Google Play's sensitive-permissions page does not name `PACKAGE_USAGE_STATS`; its use is permitted under the **User Data policy**, requiring in-app disclosure, consent before reading, a privacy policy covering it, and a Data safety form declaring installed apps and app interactions.

This produces exactly what WidgetHub needs: numeric per-app durations, on-device, no network, no provider ToS, no rate limit. **Cost tier 🟢, device-only, cannot be relayed** — same posture as Apple Health and Health Connect, and for the same reason.

### Degradation ladder (normative for any time-spent widget)

| Platform | Signal available | Form |
|---|---|---|
| Android | Per-app daily duration | Baseline band / flow — full fidelity |
| iOS | Threshold-crossing events only | Status list / stat tile of crossings — `confidence` unaffected, but the *unit changes* |
| Web (current milestone) | Nothing | Widget not offered |

**Same widget, different units across platforms** is a determinism problem, not just a UX one: PRD requires identical layout across platforms for identical input. Two platforms producing structurally different `streamKey`s for "time on TikTok" is the correct resolution — `screentime.app.duration` (Android) and `screentime.app.threshold_crossed` (iOS) are **different streams feeding different widgets**, not one widget with a platform branch. Record this as a design constraint before M3.

---

## Export fallbacks

**Verdict: yes, viable — and it is the only route to real attention data. Build one connector, not five.**

Specify a single **"personal data export" connector** (`provenance.fetchedVia: 'manual'`) with a per-platform normalizer set, a format-detection step, and a user-facing "last imported N days ago" staleness indicator. Five separate connectors would five-times the certification burden for one transport.

| Platform | Mechanism | Attention data | Cadence | Automatable? |
|---|---|---|---|:-:|
| **YouTube / Google** | **Google Takeout** | `watch-history.json` — JSON array, each entry with `title` ("Watched …"), `titleUrl`, `subtitles` (channel name + URL), and `time` (**ISO 8601**). Plus YouTube Music listening history, playlists, subscriptions, comments | **Scheduled exports recur every 2 months (or 6) for up to a year**; each run is a point-in-time snapshot | **Partially** — Takeout delivers to Drive/Dropbox/OneDrive/Box, so a Drive connector can pick it up. 2-month floor is the hard limit |
| **TikTok** | In-app: Profile → ≡ → Settings and privacy → Account → Download your data (**choose JSON, not TXT**) | **The richest of the five.** `Activity/` folder: **Video Browsing History** (every video watched, with timestamps and URLs), **Like List** (with dates), **Favorite** videos/sounds/hashtags, Share History, Search History. Also Profile, Comments, DMs, Video, App Settings | Prepared **in seconds to a few hours**; user must request each time | **No** — no API, no scheduling, no cloud destination |
| **Instagram / Facebook** | **Export Your Information (EYI)** — Meta's consolidation of Download Your Information + Transfer Your Information | `posts_viewed.json`, `videos_watched.json` — but **only ~6–13 days with gaps** (see Instagram section). Plus posts, messages, comments, followers, searches, login history | Most exports arrive **within 48 hours**; download link expires **after ~4 days** | **Partially** — EYI supports direct transfer to ~15 destinations including Google Drive and Dropbox, and **Meta runs a third-party developer onboarding portal with deeplinking into EYI**, so WidgetHub can deep-link the user straight into the export flow. There is still **no API**: EU regulators note *"an API or other suitable automatic transfer has not yet been implemented with Meta"* |
| **Snapchat** | Settings → Privacy Controls → My Data, **Export JSON Files** on | `snap_history.json`, `talk_history.json`, `login_history.json`, `search_history.json`, `friends.json`, `ranking.json`. **No screen time** | Manual request, emailed link | **No** |

**Design notes that matter:**

- **`observedAt` vs `ingestedAt` carries the whole weight here.** Export entries are historically accurate (`observedAt` from the file's timestamp) but arrive in bulk weeks later (`ingestedAt` = import time). §6.3's split means analytics and baselines are correct while "what's new since I last looked" correctly stays quiet. **No phantom anomalies on import** — but this must be tested explicitly; a naive implementation will fire 400 alerts the moment a user imports six weeks of TikTok history. Add "bulk backfill produces no alerts" to the connector's failure matrix.
- **Idempotency is non-trivial.** Exports overlap heavily. Use a deterministic content hash over (platform, video URL, timestamp) as `upstreamId`; the certification checklist already requires this.
- **The YouTube ToS question.** Takeout data is exported *by the user, under their own account*, and is plausibly not "API Data" under the YouTube API Services ToS — which would remove the 30-day storage cap that constrains the live connector. This is the single most valuable open legal question in this research: **if Takeout data is outside the API ToS, WidgetHub can hold years of watch history; if it is inside, it cannot hold 31 days.** Resolve with counsel before designing retention. (LOW–MEDIUM confidence; do not build on either assumption yet.)
- **Staleness must be visible, not hidden.** An export-backed widget whose newest datum is 40 days old must render as stale per §6.4, not as a confident current value. `confidence < 1` and the forecast/stale visual treatment of §8.7 apply.

---

## Pitfalls

### Critical

**1. Meta kills personal-use integrations. Repeatedly. On short notice.**
Instagram Basic Display: announced September 2024, **dead 4 December 2024 — roughly three months of notice** for the only personal-account API. `publish_actions`: most apps cut off 1 August 2018, last extensions ended 1 February 2020. Groups API: closed 22 April 2024. `user_posts`/`user_likes`: allowed usage narrowed in v14.0. Graph API is now at v27.0 with ~2 major versions per year, each a potential breaking change.
*Prevention:* do not build anything load-bearing on Meta. The Tier C placement is not conservatism, it is pattern recognition across four separate shutdowns.

**2. YouTube's 30-day storage cap vs. WH-001 and the baseline engine.**
Authorized Data other than Analytics/Reporting and statistical-endpoint metrics must be deleted or refreshed within 30 calendar days. Baselines need ≥4 weeks. The replay corpus needs months.
*Prevention:* accept the derived-metrics amendment (Section 5 → Analytics & Reporting) **before** building; store only counts and derived aggregates long-term; set `ttlSeconds: 2592000` on every text/ref signal from this connector; re-verify authorization every 30 days. *Detection:* any YouTube-sourced signal with `value.kind === 'text'` and `ttlSeconds === null` is a policy violation — make this a lint rule, not a review item.

**3. Per-project quotas make YouTube a Strava-shaped problem.**
10,000 units/day is per Cloud project, not per user. At a 15-minute poll cadence that is ~25 users.
*Prevention:* per-user fetch scheduling from the first commit (the PRD already flags this pattern for Strava); file the compliance audit early — it demands legal-entity details, a working demo account with credentials, privacy-policy and OAuth-flow screenshots, Cloud project numbers, and per-endpoint justification.

**4. The product-fit inversion (restated because it is the most important one).**
Every live-API-reachable number on these platforms is a social-validation metric. Building them produces an engagement surface, violating the spirit of PRD §21.4 while technically satisfying §8.3's comparator rule.
*Prevention:* charter the area as consumption-awareness, not account-performance. Ban follower/subscriber/likes-received widgets at the manifest-review level, the same way the SDK linter bans pie charts.

### Moderate

**5. A registered business entity is required almost everywhere.**
Meta Advanced Access → Business Verification, mandatory. TikTok higher-volume production → Business Center onboarding + business verification (*"verification can take days"*). YouTube quota extension → compliance audit naming a legal entity. TikTok Data Portability → privacy and security review. Google Data Portability → annual re-verification, plus a security assessment for restricted scopes.
*Implication:* Acumenus Data Sciences must be the registered developer entity for all of these, and the **annual** re-verification obligations (Google OAuth, Google DPA) join Gmail CASA as recurring compliance cost in §24.3 — three annual reviews, not one.

**6. Google Data Portability API excludes anyone under 18 — and most of the planet.**
*"The Data Portability API does not support access by accounts of users under 18."* Availability is **EEA + UK + Switzerland only** (Google runs the UK leg voluntarily); the supported-country list is the EU member states. Not the US.
*Implication:* the DPA is **not** a path to YouTube watch history for a US-first product, and it is structurally unavailable to the youngest segment of the stated audience. Google Takeout — globally available, no age gate — is the fallback for the fallback.

**7. Age-gating generally.** WidgetHub explicitly targets "from a 14-year-old." Every portability mechanism and several API surfaces restrict minors, and each platform applies additional teen-account restrictions on third-party access. Any youth-media connector needs an age-aware onboarding branch. This deserves its own research pass before implementation; it is out of scope here and should be flagged in the roadmap.

**8. Scope-grant migrations break existing users.** TikTok's `user.info.stats` is approved separately and **users who authorized before the grant must re-authorize**. Any incremental scope request is a silent-breakage event.
*Prevention:* revocation and re-consent must surface as `stalled` + reconnect — already a certification requirement, but this is the connector that will exercise it first.

**9. Policy velocity is high even where APIs are stable.** YouTube restructured quotas on 1 June 2026 (granular buckets) and reversed a 2020 upload-privacy policy on 2 November 2026. TikTok's rate-limit page was last updated 30 November 2026. Training data on any of these numbers is unreliable; re-verify at implementation time.

### Minor

**10. `newItemCount` is a boolean.** Designing a "7 new uploads" widget against it will silently produce "1". Caught here; must not be re-learned in implementation.

**11. Hard pagination ceilings.** `LL` caps at the **5,000** most recent likes (a playlist limit, not an API limit — older likes are unreachable by any app). `videos.list?myRating=like` stops at **1,000**. Neither is a full history.

**12. Instagram's professional rate limit scales with the account's own impressions** (`4800 × Number of Impressions`/24 h), so low-engagement accounts are rate-starved — a quiet trap if the professional path is ever revisited.

### Scraping — explicitly infeasible, product-banned

Every "Instagram API" and "TikTok API" vendor surfaced during this research that claims personal-account feed access is scraping-backed. Per `CONTRIBUTING.md` §1.4 and the Tier C entry on credential screen-scraping, **all of these are out of scope regardless of what they offer.** This includes: third-party Instagram feed services, TikTok profile scrapers, and any provider offering "watch history" for platforms whose official APIs do not expose it. If a vendor offers data the first-party API does not, the data is scraped. No exceptions, no evaluation, no vendor review.

---

## Sources

Official documentation (HIGH confidence):

- Meta — [Instagram Platform](https://developers.facebook.com/docs/instagram-platform) and [Instagram Platform Overview](https://developers.facebook.com/docs/instagram-platform/overview) — professional-accounts-only requirement, verbatim; rate-limit formula. Retrieved 2026-12-14.
- Meta — [Instagram Insights](https://developers.facebook.com/docs/instagram-platform/insights) — `views`/`viewers`/`profile_views`, 90-day storage, <100-follower metric gaps. Retrieved 2026-12-14.
- Meta — [Permissions Reference](https://developers.facebook.com/docs/permissions) — the `user_*` permission enumeration. Retrieved 2026-12-14.
- Meta — [Graph API v14.0 changelog](https://developers.facebook.com/docs/graph-api/changelog/version14.0/) — `user_posts` and `user_likes` allowed-usage narrowing, verbatim.
- Meta — [GET /{user-id}/posts](https://developers.facebook.com/docs/graph-api/reference/user/posts/) — edge still present in v27.0; timeline/tagged limitation.
- Meta — [Graph API Rate Limiting](https://developers.facebook.com/docs/graph-api/overview/rate-limiting/) — undisclosed user-level limits; `200 × Number of Users` app-level.
- Meta — [Access Levels](https://developers.facebook.com/docs/graph-api/overview/access-levels) — Advanced Access requires App Review + Business Verification.
- Google — [YouTube Data API: Determine Quota Cost](https://developers.google.com/youtube/v3/determine_quota_cost) — 100 `search.list` / 100 `videos.insert` / 10,000 shared units; per-method costs. Retrieved 2026-12-14.
- Google — [YouTube Data API: channels](https://developers.google.com/youtube/v3/docs/channels) — `relatedPlaylists` now only `likes` and `uploads`; `LL` owner-only.
- Google — [YouTube Data API: subscriptions](https://developers.google.com/youtube/v3/docs/subscriptions) — `newItemCount` returns 0 or 1 for `mine=true`.
- Google — [YouTube Data API: videos.list](https://developers.google.com/youtube/v3/docs/videos/list) — `myRating`, OAuth requirement, 1,000-item pagination ceiling.
- Google — [YouTube Data API Revision History](https://developers.google.com/youtube/v3/revision_history) — granular quota change dated **1 June 2026**; November 2026 entries.
- Google — [YouTube API Services Developer Policies](https://developers.google.com/youtube/terms/developer-policies) — §III.E 30-calendar-day storage rule, aggregation restriction, compliance-audit requirement. **The decisive source for the YouTube verdict.**
- Google — [Additional policies for derived metrics and data storage](https://developers.google.com/youtube/terms/derived-metrics-policy) — 36-month allowance, amendment-acceptance process, acceptable derived-metric categories.
- Google — [Data Portability API: Available OAuth Scopes](https://developers.google.com/data-portability/user-guide/scopes) — the 15 YouTube scopes.
- Google — [Data Portability API: Overview](https://developers.google.com/data-portability/user-guide/overview) — **no access for accounts of users under 18**; verification and annual re-verification requirements.
- Google — [Share a copy of your data with a third party](https://support.google.com/accounts/answer/14452558) — EEA country list; UK operated voluntarily.
- TikTok — [Scopes Reference](https://developers.tiktok.com/docs/en/tiktok-api-scopes) — full scope list including `portability.*`; confirms absence of any watch-history scope.
- TikTok — [Rate Limits](https://developers.tiktok.com/docs/en/tiktok-api-v2-rate-limit) — 600/min for `/v2/user/info/`, `/v2/video/list/`, `/v2/video/query/`; one-minute sliding window. Page last updated **30 November 2026**.
- TikTok — [Display API: Get Started](https://developers.tiktok.com/doc/display-api-get-started/) — required scopes and returned fields.
- TikTok — [Data Portability API](https://developers.tiktok.com/products/data-portability-api/) — *"available to qualified applicants globally"* but *"currently only covers data for TikTok users in the EEA and UK"*; eligibility criteria.
- TikTok — [App Review Guidelines](https://developers.tiktok.com/docs/en/app-review-guidelines) — demo-video requirements, sandbox-first rule.
- Snap — [Login Kit Overview](https://developers.snap.com/snap-kit/login-kit/overview) — the four scopes; *"does not provide access to personal user data, such as private messages, shared content or contacts."*
- Apple — [Screen Time API documentation](https://developer.apple.com/documentation/screentimeapidocumentation) — framework set (page body did not render via fetch; constraint details corroborated below).

Secondary, verified against multiple independent sources (MEDIUM confidence):

- Apple Developer Forums — [Send device activity data to external server](https://developer.apple.com/forums/thread/727958), [Unable to save data from DeviceActivityReport](https://forums.developer.apple.com/forums/thread/736351), [Is Screen Time trapped inside DeviceActivityReport on purpose?](https://developer.apple.com/forums/thread/817516) — the report-extension sandbox cannot make network requests or move content out; App Group writes throw on device. Corroborated by [Six things Apple's Screen Time API won't do](https://dev.to/warden_to/six-things-apples-screen-time-api-wont-do-from-building-an-iphone-app-blocker-5bl3) and [The iOS Screen Time API in 2026](https://dev.to/twillywill/the-ios-screen-time-api-in-2026-what-apples-docs-dont-tell-you-151e) (per-bundle-ID entitlement approval).
- Android — [UsageStatsManager source](https://android.googlesource.com/platform/frameworks/base/+/master/core/java/android/app/usage/UsageStatsManager.java); Play User Data policy applicability to `PACKAGE_USAGE_STATS` as of November 2026.
- YouTube watch-history closure — [YouTube Data API Revision History](https://developers.google.com/youtube/data/revision_history) plus multiple corroborating reports of `403 watchHistoryNotAccessible`; `watchHistory`/`watchLater` unexposed since **September 2016**.
- `LL` 5,000-item ceiling — [3 YouTube Data API traps I hit deleting liked videos in bulk](https://dev.to/samwootton/3-youtube-data-api-traps-i-hit-deleting-liked-videos-in-bulk-1a9n), corroborated by YouTube playlist-limit documentation.
- Google Takeout `watch-history.json` schema and 2-/6-month scheduling — [YouTube watch-history.json Format & Fields](https://playbackstats.com/guides/youtube-watch-history-json), [Export YouTube Data via Google Takeout](https://takeoutday.org/guides/how-to-export-youtube-data).
- TikTok export folder structure and `Video Browsing History` / `Like List` contents — [What Each Folder in the TikTok Data Export Means (2026)](https://ttwrapper.com/blog/tiktok-data-export-folders-explained), [How to Download Your TikTok Data (JSON Export)](https://scroll-back.com/guides/how-to-download-your-tiktok-data).
- Instagram `posts_viewed.json` / `videos_watched.json` and the short export retention window — [instagram-watch-history (GitHub)](https://github.com/PierreRtec/instagram-watch-history), [Instagram Watch History Only Goes Back 30 Days and Skips Posts](https://crownmediacreative.com/instagram-watch-history/). **The ~6–13-day export figure is the weakest claim in this document — verify empirically with a real export before specifying the connector.**
- Meta Export Your Information consolidation, ~15 destinations, third-party onboarding portal and deeplinking, and the absence of an API — [Meta DMA Compliance Report 2026 (non-confidential public summary)](https://ppc.land/content/files/2026/03/Non-confidential-Public-Summary-of-Meta-s-DMA-Compliance-Report--2026.pdf), [Can Data Portability Shift Power in Europe's Digital Ecosystem?](https://www.techpolicy.press/can-data-portability-shift-power-in-europes-digital-ecosystem/).
- Snapchat My Data JSON contents — [How do I download my data from Snapchat?](https://help.snapchat.com/hc/en-us/articles/7012305371156-How-do-I-download-my-data-from-Snapchat) plus corroborating export guides.
- Instagram Basic Display shutdown date (4 December 2024) — multiple independent sources; the replacement's professional-only gate is confirmed by Meta's own documentation above.

### Gaps and open questions

1. **Is Google Takeout data subject to the YouTube API Services ToS?** Determines whether WidgetHub may retain years of watch history or 30 days. **Requires counsel.** Highest-value unresolved question in this research.
2. **Does a personal weekly like-count qualify as an acceptable derived metric** under the YouTube amendment? Plausible (*"custom channel scores/ratios"*) but not confirmed. Requires submitting the amendment form.
3. **Instagram export retention window** — measure with a real export rather than trusting the ~6–13-day secondary claim.
4. **Minor-user handling** across all connectors — age-gating interacts with COPPA, platform teen-account rules, and the DPA's under-18 exclusion. Needs its own research pass before any youth-media connector is implemented.
5. **`user_photos`/`user_videos` current status** — absent from the fetched permissions reference, but the page may have rendered partially. Immaterial to the verdict (Facebook is Tier C regardless), but do not cite their removal as established fact.
