# Data sources

Every provider WidgetHub can read from, with its cost, auth model, real rate ceiling, licensing, and attribution obligation. **No connector ships without a row here.** Terms are summarized in good faith; the provider's own terms govern.

**Cost legend:** 🟢 no key required · 🟡 free tier, signup required · 🔴 metered or paid
**Path:** where the fetch happens — `device` (direct from your machine), `relay` (brokered), `webhook` (pushed to the relay)

> **Normative: prefer device-direct wherever the provider's terms allow it.** Every connector's design review must justify why it is not device-direct. The relay is a last resort, not a default — this ordering is what keeps the privacy claim in [`PRIVACY.md`](PRIVACY.md) true.

---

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
| **Plaid** — finance (US/CA/EU) | 🔴 | relay + webhook | OAuth / Link | per-item | **~$0.30–1.80 per connected item per month depending on product mix — the dominant COGS line, and the reason finance is a paid feature** |

**Eleven of eighteen require no key.** The floor is low on purpose: a user who connects nothing still gets a populated, genuinely useful board on day zero.

---

## Tier B — post-GA, priority order

| Connector | Cost | Note |
|---|:-:|---|
| Microsoft Graph — Outlook, Teams presence | 🟡 | Second-largest calendar/mail ecosystem |
| Slack | 🟡 | **Presence and counts only; never message content** |
| Linear / Jira | 🟡 | Top request from the Operator archetype |
| Spotify / Last.fm | 🟡 | Low utility, high charm |
| Market data — equities, FX, crypto | 🔴 | Redistribution licensing is the hard part, not the API |
| Carrier tracking — UPS/FedEx/USPS/DHL | 🟡 | Fragmented; email-parse fallback |
| Utilities — Green Button | 🟡 | US-centric standard |
| Garmin / Oura / Whoop / Fitbit | 🟡🔴 | Each a separate partner agreement; Whoop and Oura gate on approval |
| PagerDuty / Opsgenie | 🟡 | On-call |
| Nightscout / xDrip — CGM | 🟢 | High value for an underserved group; **strictly descriptive display** |
| Matrix / Signal — metadata | 🟢 | Audience overlap with our privacy posture |

**Google Fit is deliberately absent** — the Fit APIs are deprecated; we target Health Connect only.

---

## Tier C — explicitly out of scope

Recorded so it is not revisited.

| Not integrating | Why |
|---|---|
| WhatsApp | No personal-use API |
| iMessage | No API; reading the local database is a support and security liability |
| Instagram / TikTok / X | Hostile and unstable terms, and feed-shaped data we do not want |
| Any bank via credential screen-scraping | Violates [`CONTRIBUTING.md`](CONTRIBUTING.md) §1.4 |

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

## Rate limits as courtesy

We honor rate limits beyond what enforcement requires. Conditional requests, caching, and backoff are certification requirements because **a popular client that hammers a free public API gets that API shut down for everyone** — including for the projects that depend on it more than we do.
