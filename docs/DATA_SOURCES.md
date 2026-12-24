# Data sources

Every provider DayFlow can read from, with its cost, auth model, real rate ceiling, licensing, and attribution obligation. **No connector ships without a row here.** Terms are summarized in good faith; the provider's own terms govern.

**Cost legend:** 🟢 no key required · 🟡 free tier, signup required · 🔴 metered or paid
**Path:** where the fetch happens — `device` (direct from your machine), `relay` (brokered), `webhook` (pushed to the relay)

> **Normative: prefer device-direct wherever the provider's terms allow it.** Every connector's design review must justify why it is not device-direct. The relay is a last resort, not a default — this ordering is what keeps the privacy claim in [`PRIVACY.md`](PRIVACY.md) true.

---

> **Amendment A1 (2026-12-14).** Youth-media and fintech research (`.planning/research/YOUTH-MEDIA.md`, `FINTECH.md`) added four Tier A connectors, five Tier B rows, and corrected Tier C's grounds against primary sources. CORS measurements cited below were taken 2026-12-14 and are perishable — re-verify before implementation.

## Tier A — v1.0 GA

| Connector | Cost | Path | Auth | Rate ceiling (the real one) | License / attribution |
|---|:-:|---|---|---|---|
| **Open-Meteo** — weather, air quality, pollen, solar | 🟢 | device | none | 10 k calls/day non-commercial; self-hostable | **CC-BY 4.0 — attribution rendered in the widget detail view, not only in a legal page** |
| **NWS / Meteoalarm** — severe weather | 🟢 | device | none | Generous; descriptive User-Agent required | US/EU public domain; agency attribution |
| **Solar & lunar** — daylight, phase | 🟢 | device | none | **No network — computed locally** | Local ephemeris calculation |
| **ICS / iCalendar** — any calendar URL | 🟢 | device | none or Basic | Polite polling; ETag honored | Per-publisher |
| **RSS / Atom / JSON Feed** | 🟢 | device | none | Conditional GET mandatory | Per-publisher |
| **GTFS-Realtime** — transit | 🟢 | device | varies by agency | Per-agency | Per-agency; **attribution usually required** |
| **Home Assistant** | 🟢 | device (LAN) | long-lived token | Local; WebSocket subscription, not polling | Apache 2.0; user-owned instance |
| **Apple Health** | 🟢 | **device only** | OS permission | OS-governed | **Cannot be relayed.** Apple prohibits server transmission of HealthKit data for most purposes — a core reason this architecture is local-first. |
| **Health Connect** (Android) | 🟢 | **device only** | OS permission | OS-governed | Google health-data policy restricts transfer |
| **Device calendar / contacts** | 🟢 | device | OS permission | n/a | Read-only, least scope |
| **Generic REST / JSON** | 🟢 | device or relay | user-supplied | user-configured | SSRF-guarded ([`SECURITY.md`](SECURITY.md)) |
| **Inbound webhook** | 🟢 | webhook | HMAC | 60/min/user | Signed; replay-protected |
| **Google Calendar** | 🟡 | relay | OAuth 2.0 | 1 M queries/day project quota | Sensitive scope — **annual verification** |
| **Gmail** — metadata only | 🟡 | relay | OAuth 2.0, `gmail.metadata` | 250 quota-units/user/sec | **Restricted scope — requires an annual CASA Tier-2 security assessment at real cost.** We request metadata only; never message bodies. |
| **GitHub** | 🟡 | device or relay | OAuth / fine-grained PAT | 5 k/hr authenticated | Permissive |
| **Strava** | 🟡 | relay | OAuth 2.0 | **200/15 min and 2 k/day _per application_** — the binding constraint; requires per-user fetch scheduling | Attribution and branding rules strictly enforced |
| **Todoist** | 🟡 | relay | OAuth 2.0 | 450/15 min | Permissive |
| **Plaid** — banking (US/CA/EU) | 🔴 | relay + webhook | OAuth / Link | per-item | **~$0.30–1.80 per connected item per month depending on product mix — the dominant COGS line, and the reason finance is a paid feature.** Banking only post-A1 (investments → SnapTrade, Tier B). Holdings and Transactions are separate per-Item monthly subscriptions that bill while the token lives. |
| **Self-custody wallet watch** — BTC/ETH/SOL *(A1)* | 🟢 | device | none / BYO key | mempool.space, Blockstream Esplora, Etherscan V2 (BYO), Blockscout, Solana public RPC — all `ACAO: *` (verified 2026-12-14) | Zero cost, zero regulatory surface; an address cannot move funds |
| **Crypto spot prices** *(A1)* | 🟢 | device | none | Coinbase/Kraken/Binance.US public tickers + CoinPaprika, keyless, CORS-clean (verified 2026-12-14) | For held positions prefer broker-delivered prices — don't buy market data twice |
| **Gemini** — exchange *(A1)* | 🟡 | device | **BYO read-only key (Auditor role)** | the one exchange whose private endpoints pass browser CORS (verified 2026-12-14) | Read-only enforced at the provider's role level; key stored locally encrypted |
| **Manual data-export import** *(A1)* | 🟢 | device | user-supplied file | n/a | One connector, per-platform normalizers (TikTok export richest; Google Takeout schedulable). `fetchedVia: 'manual'`; `observedAt` from the export's own timestamps. **The only route to actual attention data.** |

**Fifteen of twenty-two require no key.** The floor is low on purpose: a user who connects nothing still gets a populated, genuinely useful board on day zero.

---

## Tier B — post-GA, priority order

| Connector | Cost | Note |
|---|:-:|---|
| Microsoft Graph — Outlook, Teams presence | 🟡 | Second-largest calendar/mail ecosystem |
| **SnapTrade** — brokerage aggregation *(A1)* | 🔴 | Displaces Plaid for investments: $100/mo + $1/connected-user/mo (Daily tier, structurally read-only); covers Public/Webull/eToro/moomoo. Needs the M2 relay; pulls a GLBA Safeguards program forward. Open: device-grant public-client eligibility. |
| **Coinbase / Kraken / Binance.US** — exchanges *(A1)* | 🟡 | **Desktop/mobile only — all three refuse cross-origin private calls (verified 2026-12-14). Never solve with a relay proxy.** BYO read-only keys once a non-browser client exists. Coinbase OAuth is approved-partners-only; Binance.com is HTTP 451 from the US. |
| **YouTube** — own account *(A1)* | 🟡 | Thin: liked videos (≤5,000), subscriptions, new-content flag; watch history closed since 2016. **Gated on counsel**: Developer Policies §III.E 30-day storage cap vs. our baselines. Quota per-project (10k units + 100 searches/day since 2026-06-01). |
| **TikTok** — own account *(A1)* | 🟡 | Thinner: Display API, 600 req/min, review days–2 weeks. No scope for watch history, likes given, or time spent — the data export (Tier A manual import) is the real path. |
| **Android screen time** — `UsageStatsManager` *(A1)* | 🟢 | The honest "time on TikTok" path: real per-app durations, OS-level, consented. Android-only; needs the M3 client. iOS equivalent is architecturally infeasible (Tier C). |
| Slack | 🟡 | **Presence and counts only; never message content** |
| Linear / Jira | 🟡 | Top request from the Operator archetype |
| **Spotify** *(relay OAuth 2.0 + PKCE)* | 🟡 | Per-user Now Playing, playback controls, device transfer, playlists, queue, search (limit ≤ 10). Dev Mode capped at 5 allowlisted Premium users (2026); public multi-user requires Business Tier KYB. Playback controls require Spotify Premium; listening state degrades calmly on Free. |
| Last.fm | 🟡 | Read-only scrobble / now-playing alternative without Spotify Premium or Dev Mode user cap |
| Market data — equities watchlist | 🔴 | Narrowed by A1: held-position prices arrive with holdings; crypto spot is keyless Tier A. The only expensive item is equity quotes for non-held watchlists — every surveyed free tier is non-commercial; licensing is the obstacle, not the API. |
| Carrier tracking — UPS/FedEx/USPS/DHL | 🟡 | Fragmented; email-parse fallback |
| Utilities — Green Button | 🟡 | US-centric standard |
| Garmin / Oura / Whoop / Fitbit | 🟡🔴 | Each a separate partner agreement; Whoop and Oura gate on approval |
| PagerDuty / Opsgenie | 🟡 | On-call |
| Nightscout / xDrip — CGM | 🟢 | High value for an underserved group; **strictly descriptive display** |
| Matrix / Signal — metadata | 🟢 | Audience overlap with our privacy posture |

**Google Fit is deliberately absent** — the Fit APIs are deprecated; we target Health Connect only.

---

## Tier C — explicitly out of scope

Recorded so it is not revisited. Grounds corrected by Amendment A1 against 2025–2026 primary sources.

| Not integrating | Verified grounds |
|---|---|
| **Instagram** | **No personal-account read API exists** — Basic Display shut down 2024-12-04; replacements are professional-accounts-only. *(Supersedes the v1.0 "hostile terms" reasoning.)* |
| **Facebook** | `user_posts` allowed-usage narrowed (Graph v14.0+) to photo-book apps and under-18 parental monitoring — a dashboard is neither; Business Verification mandatory regardless |
| **Snapchat** | Login Kit exposes display name, external ID, Bitmoji only; nothing to connect |
| **iOS Screen Time as a signal source** | `DeviceActivityReport` cannot export data from its sandbox; only threshold booleans are reachable |
| WhatsApp | No personal-use API; community bridges automate the user's linked-device session (PRD §18.1). Handoff links only (PRD §15.5) |
| Facebook Messenger, Instagram messages | No personal inbox API; community bridges use the user's session cookies (PRD §18.1). Handoff links only |
| iMessage | No API; reading the local database is a support and security liability |
| X | Hostile and unstable terms, and feed-shaped data we do not want |
| Yahoo Finance endpoints, stooq, free equity tiers as first-party connectors | Non-commercial / prohibited terms (verified 2026-12) |
| Robinhood equities | No official personal API |
| Any bank or platform via credential screen-scraping | Violates [`CONTRIBUTING.md`](CONTRIBUTING.md) §1.4 |

---

## Certification checklist

Every connector passes this before shipping. Full rationale in PRD §15.4.

- [ ] Normalizer is pure (`payload → Signal[]`), **no transport code**
- [ ] Stable `upstream_id` or deterministic content hash for idempotent upsert
- [ ] **`observedAt` is when the fact was true, not when it was fetched**
- [ ] Late and backfilled data handled and tested
- [ ] Conditional requests (ETag / `If-Modified-Since`) where supported
- [ ] Rate budget declared; backoff, jitter, and circuit breaker implemented
- [ ] Token refresh and revocation handled; revocation surfaces as `stalled` with a reconnect action
- [ ] Scopes minimal and **justified in writing**; content scopes rejected where metadata suffices
- [ ] Retention class declared; text/content classed correctly
- [ ] Licensing, attribution, and ToS reviewed and recorded **in this file**
- [ ] Golden-payload fixtures committed; normalizer unit-tested against them
- [ ] Failure matrix tested: 401, 403, 429, 5xx, malformed, empty window, clock skew
- [ ] Cost per user per month estimated and recorded
- [ ] **Written justification for why it is not device-direct** (if relay-brokered)
- [ ] *(A1)* **Keyed + device-direct ⇒ BYO key only** — first-party keys never ship in a client
- [ ] *(A1)* **Provider storage terms encoded as `ttlSeconds`** — no-storage price data expires into the staleness treatment; compliance by schema, not policy

## Rate limits as courtesy

We honor rate limits beyond what enforcement requires. Conditional requests, caching, and backoff are certification requirements because **a popular client that hammers a free public API gets that API shut down for everyone** — including for the projects that depend on it more than we do.

---

## Phase 2 connector certification

The five keyless connectors shipped in Phase 2 (`packages/connectors/src/`) each carry a `ConnectorManifest` asserted against the checklist above by `certifyConnector` (encoded in `packages/connectors/src/certification.ts`). This subsection records the "Licensing, attribution, and ToS reviewed and recorded **in this file**" checklist item for each. Device-side items (purity, observedAt honesty, failure matrix, golden fixtures) are proven by each connector's six-fixture test. Endpoint CORS postures were verified 2026-12-15 and are **perishable** — re-verify before each release.

| Connector | License | Attribution | Rate budget (real ceiling) | Retention class | Conditional requests | Upstream-id strategy | Notes |
|---|---|---|---|---|---|---|---|
| **open-meteo** | CC-BY 4.0 | *Weather data by Open-Meteo.org* (rendered in the widget detail view) | 10 000 calls/day; cadence 1800 s | high-cadence | **No** — no ETag/Last-Modified (pitfall 5); cadence is budget-driven, dedup via content hash | content-hash | Current conditions `confidence 1`; future forecast rows `confidence < 1` with a future `observedAt` (pitfall 4). |
| **solar-lunar** | Local ephemeris calculation | none | **No network** — computed locally | low-cadence | No (nothing to validate) | content-hash | The always-available day-0 source; zero endpoints. NOAA/Meeus math lives in `@dayflow/core`. |
| **rss** | Per-publisher | per-publisher (surfaced per feed) | Polite hourly polling; cadence 3600 s | text | **Yes** — ETag / Last-Modified honored | stable guid/id, content-hash fallback | Default feed NASA `www.nasa.gov/feed/` (ACAO:*). XML entity expansion disabled (`processEntities: false`) + item cap — billion-laughs DoS mitigation (T-02-12). |
| **ics** | Per-publisher | none | Polite hourly polling; cadence 3600 s | low-cadence | **Yes** — ETag honored | stable (UID + recurrence-id) | **D-13: user-supplied calendar URLs only — no CORS-clean public ICS default exists.** RRULE expansion bounded to a 90-day forward window + hard occurrence cap — malformed-ICS DoS mitigation (T-02-13). |
| **holidays** (nager.date) | nager.date (public) | *Holiday data by nager.date* | 304 on `If-Modified-Since`; cadence 86 400 s | low-cadence | **Yes** — `If-Modified-Since` → 304 | content-hash | **D-13: the day-0 holiday default**, substituting for the CORS-blocked public-holiday ICS. Default endpoint `date.nager.at/api/v3/PublicHolidays`. |

### nager.date — new Tier A source (D-13)

nager.date was adopted in Phase 2 as the day-0 public-holidays default because no browser-CORS-readable public-holiday ICS endpoint exists (verified 2026-12-15, perishable). It is keyless, device-direct, `ACAO:*`, and supports conditional requests (`If-Modified-Since` → 304). License: nager.date is a free, public, open API; attribution rendered as *Holiday data by nager.date*. No key, no cost, no regulatory surface.
