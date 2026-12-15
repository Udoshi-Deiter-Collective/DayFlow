# Research Summary — Youth-Media & Fintech Connector Areas

**Project:** WidgetHub
**Domain:** Targeted connector-feasibility research, layered on top of an already-complete PRD (stack/features/architecture/pitfalls are PRD-governed, not re-derived here)
**Researched:** 2026-12-14
**Scope of this synthesis:** `.planning/research/YOUTH-MEDIA.md` + `.planning/research/FINTECH.md` only — the product-owner-mandated reopening of PRD §15.3's Tier C posture for Gen Z/Alpha attention platforms and investing/crypto.
**Confidence:** HIGH on API/CORS mechanics (both docs verified against primary sources; fintech CORS was measured first-hand 2026-12-14). MEDIUM on export retention windows, aggregator pricing, and two open legal questions flagged below.

## Executive Summary

Both research areas land on the same structural lesson: **the data these platforms expose live is not the data WidgetHub's product thesis wants, and the data it wants is either unreachable from a browser or reachable only through a degraded, user-initiated path.** Social platforms expose follower/like/subscriber counts — vanity metrics the PRD's §21.4 engagement-mechanics ban already refuses to surface as scoreable widgets — while the actual consumption signal (watch time, watch history) is either permanently closed (YouTube since 2016, confirmed) or trapped in export files with partial, unverified retention windows. Exchanges and brokers split the same way: four of five crypto exchanges and all mainstream brokerages are architecturally sound for WidgetHub's device-direct, zero-custody model but are blocked specifically by **browser CORS policy**, not by terms — a constraint that evaporates the moment the Tauri (M2) or React Native (M3) client exists.

The recommended posture for both areas is identical and already embedded in the PRD's bones: **ship the narrow, keyless/BYO-key, device-direct slice now; charter everything else explicitly for M2/M3; and do not let CORS or a 30-day ToS cap tempt a relay-proxy shortcut**, because a proxy converts a zero-custody design into a credential-handling one and pulls a compliance program (GLBA Safeguards) or a ToS violation (YouTube non-Authorized-Data storage) forward a milestone for no capability gain. The two biggest risks are (1) building follower-count/subscriber-count widgets because they pass the comparator-rule mechanics while violating the product's actual charter, and (2) treating YouTube's 30-day Authorized Data cap as solved before counsel confirms whether Takeout exports fall inside or outside the API ToS.

## Key decisions needed

1. **YouTube: 30-day ToS retention vs. 4-week+ baselines.** YouTube API Services Developer Policies §III.E caps Authorized Data (titles, channel names, descriptions) at 30 calendar days unless replaced by a user re-auth. Statistical-endpoint metrics and *derived* metrics (weekly counts, custom scores) may be retained 36 months, but **only after accepting YouTube's derived-metrics amendment** (Section 5 → Analytics & Reporting form). **Decision needed:** accept the amendment before building; set `ttlSeconds: 2592000` on every `value.text`/`value.ref` field from this connector as a hard, lint-enforced rule.
2. **Consumption-awareness charter vs. social-validation metrics.** Every live-API-reachable number on YouTube/TikTok/Instagram/Facebook/Snapchat is a reaction metric (followers, likes-received, subscribers). **Decision needed:** charter the youth-media area as *consumption-awareness* (sourced from exports + Android usage stats), not *account-performance*, and ban follower/subscriber/likes-received widgets at manifest-review time — a denylist rule in the SDK linter, the same mechanism that already bans pie charts.
3. **SnapTrade vs. Plaid for investments.** SnapTrade's `read`-scope OAuth, free Personal-key BYO path (device-direct, CORS-verified), and per-*user* (not per-Item) billing fit the product better than Plaid Investments' per-Item monthly subscription that bills forever on an abandoned connection. **Decision needed:** SnapTrade becomes the connector of record for investments; Plaid stays for banking only. PRD §15.3's Plaid row needs a scope note.
4. **CORS gates exchange connectors to the desktop milestone.** Gemini is the only crypto exchange callable from a browser (measured, 2026-12-14); Coinbase, Kraken, Binance.US, and Robinhood-crypto all fail preflight. **Decision needed:** these four ship as Tauri/React Native connectors in M2/M3, stated as such in the roadmap, so nobody "fixes" the CORS wall with a relay proxy (which would create a credential-handling surface and pull GLBA Safeguards forward a milestone).

## What ships in THIS milestone (M0+M1 web alpha)

PROJECT.md scopes v1 to web-only, device-direct, no relay. Cross-referencing both research files against that constraint, the web-feasible set is narrow and almost entirely new:

**Feasible now (web, keyless or BYO-key, device-direct):**
- **Self-custody wallet watching** — `mempool.space` (native xpub/descriptor support, recommended primary for BTC), Blockstream Esplora (failover), Blockchair (multi-chain fallback), Etherscan V2 (BYO user key, EVM), Blockscout (keyless EVM fallback), Solana public RPC (low-cadence default + BYO-key upgrade). All CORS-clean, all keyless or user-owned-key, zero cost line, zero regulatory surface (watch-only public identifiers; private keys/seed phrases explicitly refused at the input layer).
- **Crypto spot prices** — Coinbase `/v2/prices/spot`, Coinbase Exchange ticker/candles, Kraken public, Binance.US public, CoinPaprika (all keyless, measured `ACAO: *`/origin-reflecting); CoinGecko Demo under the **user's own** key (never a shipped WidgetHub key — that breaches terms and shares one quota across the user base).
- **Gemini — Auditor role key (BYO)** — the one exchange that is browser-callable; build it first as the reference implementation for the whole exchange-key pattern.
- **FX/macro** — Frankfurter (ECB FX, keyless) device-direct; FRED is relay-only (no CORS) so it is out of scope for a relay-less milestone, with the added trap that `SP500`/`VIXCLS` are non-redistributable regardless.
- **Export-file connector pattern (generic)** — a single "personal data export" connector (`fetchedVia: 'manual'`) with per-platform normalizers, is architecturally web-compatible (user uploads a file; no live API call). Worth speccing the shape now even if the youth-media normalizers themselves land later.
- **Gemini (LLM, BYO key)** — already in scope per PROJECT.md's M3 note on the AI layer being deferred; flagged here only to avoid confusing Gemini-the-LLM with Gemini-the-exchange above.

**Explicitly NOT this milestone — most youth-media and all brokerage work is M2/M3:**
- YouTube/TikTok live-API connectors — relay path (confidential OAuth client, per-user quota scheduling), which does not exist until M2.
- Export-file *normalizers* for YouTube/TikTok/Instagram/Snapchat — low effort to speed once the generic connector exists, but gated behind the generic connector landing and behind the open legal/retention questions (see Gaps).
- Android usage-stats / iOS Screen Time — native-platform APIs, M3 mobile milestone by construction.
- SnapTrade/Plaid Investments (brokerage holdings) — SnapTrade OAuth is a confidential client (relay required); Plaid is already PRD-scoped to M3.
- Coinbase/Kraken/Binance.US/Robinhood-crypto keyed connectors — CORS-blocked on web, Tauri/RN-only.

## New requirements the research generates

- **`ttlSeconds` on broker/platform-sourced text fields is now policy, not hygiene.** YouTube's 30-day Authorized Data cap and SnapTrade's "market data cannot be stored, resold, or redistributed" clause both require a short, non-null `ttlSeconds` on specific field classes (YouTube: titles/channel names; SnapTrade/Plaid: security prices, not quantities/cost-basis/transactions). Add a lint rule: any YouTube-sourced `value.kind === 'text'` signal with `ttlSeconds === null` fails certification.
- **"Device-direct + keyed source ⇒ BYO-key only" certification rule, with no exception path.** Applies generally (Etherscan, CoinGecko, Helius, Alpha Vantage) and specifically (crypto exchange keys). A shipped WidgetHub key in a client binary is a quota breach for every user simultaneously and, for several providers, a terms violation.
- **Follower/like/subscriber-count widget ban at manifest review.** Must be enforced the same way the nine-form grammar and palette validator are enforced — a build-time or review-time denylist, not a style guideline, because these metrics pass the §8.3 comparator rule mechanically while violating §21.4's spirit.
- **One manual-export connector with per-platform normalizers**, not five separate connectors. Single `fetchedVia: 'manual'` transport, format-detection step, staleness indicator ("last imported N days ago"), and an explicit test case: bulk backfill of weeks of history must produce zero phantom "new since last looked" alerts (§6.3's `observedAt`/`ingestedAt` split should already handle this, but it needs an explicit failure-matrix entry).
- **Finance-category SDK-linter denylist**: directive verbs (should/consider/rebalance/buy/sell/diversify), projections, and prescriptive band labels ("too concentrated," "underweight") are banned in the finance widget category — this is WidgetHub's actual regulatory shield (not the *Lowe v. SEC* publisher's exclusion, which doesn't apply to personalized holdings data).
- **Idempotency via content hash** for export-connector `upstreamId` — exports overlap heavily across import cycles; deterministic hash over (platform, item URL/id, timestamp).
- **Credential-storage rule for exchange keys**: device keystore only, never signals DB, never `localStorage`, never a sync payload — PRD §14.2's "what does not sync" list needs exchange credentials named explicitly.

## PRD amendments required

**§15.3 Tier C — reasoning correction, not just a verdict change.** Current text: *"Instagram/TikTok/X (hostile and unstable terms, and feed-shaped data we do not want)."* This conflates two different platforms with two different problems:
- **Instagram and Facebook stay in Tier C, but the reason changes:** not "hostile terms" — **no API for personal accounts exists at all** (Instagram Basic Display died 4 Dec 2024, replacements are professional-account-only; Facebook's `user_posts`/`user_likes` allowed-usage clauses structurally exclude a personal dashboard, confirmed against the v14.0 changelog).
- **Snapchat joins Tier C explicitly** (currently unlisted) — Login Kit exposes four identity scopes and nothing else; cleanest "no" of the five, record so it's not revisited.
- **YouTube is promoted to Tier B**, with caveats: Tier B candidate pending (a) the derived-metrics amendment acceptance and (b) counsel confirmation on the Takeout-vs-API-ToS question. Live-API surface is thin (liked-videos timestamps, boolean new-content flag, subscription counts) — watch history is permanently closed since September 2016, not merely currently unavailable.
- **TikTok is promoted to Tier B**, scope-limited and thin: for a pure-consumer user the entire readable surface is `following_count`/`follower_count` (one vanity, one not). Approvable but substantively near-empty; the Data Portability API path to watch history is EEA/UK-only, not viable for a US-first product.
- **A new Tier A-candidate row: "personal data export" generic connector** — the only honest route to real attention data across all five platforms, keyed by `fetchedVia: 'manual'`.
- **§15.3 finance rows:** add SnapTrade (both OAuth-relay and Personal-key BYO rows) as the connector of record for investments; annotate the existing Plaid row to scope it to banking given SnapTrade's per-user vs. per-Item billing advantage and the "bills forever on an abandoned Item" pitfall. Add the self-custody watching and keyless-crypto-spot rows to Tier A (no key, device, zero cost).

**New `DATA_SOURCES.md` rows:** mempool.space, Blockstream Esplora, Blockchair, Etherscan V2, Blockscout, Solana public RPC, CoinGecko Demo (BYO), Coinbase spot/Exchange, Kraken public, Binance.US public, CoinPaprika, Frankfurter, Gemini (Auditor key), SnapTrade (OAuth + Personal key) — each needs a licence-class field per the fintech doc's pitfall #9 (non-commercial free tiers adopted during prototyping and never re-examined before launch); a release gate should assert no row is marked non-commercial for a shipped first-party connector.

## Watch out for

Top 5 pitfalls across both files, each with its phase implication:

1. **Meta kills personal-use integrations repeatedly, on short notice** (Instagram Basic Display: ~3 months' notice; Groups API; `publish_actions`; `user_posts`/`user_likes` narrowing in v14.0). *Phase implication:* do not build anything load-bearing on Meta, ever — Tier C placement is pattern recognition, not conservatism. No phase should plan Instagram/Facebook live-API work.
2. **YouTube's 30-day storage cap collides with WH-001 and the baseline engine** (baselines need ≥4 weeks; the replay corpus needs months). *Phase implication:* the derived-metrics amendment must be accepted and the `ttlSeconds` lint rule must exist *before* any YouTube connector phase is built, not as a follow-up fix.
3. **Designing finance for the web alpha when four of five exchanges can't be called from a browser — and "fixing" it with a relay proxy.** A proxy that forwards a signed exchange request handles the user's key in transit, converting zero-custody into credential-handling for no capability gain over waiting for M2. *Phase implication:* explicitly scope Coinbase/Kraken/Binance.US/Robinhood-crypto to the Tauri milestone in the roadmap text itself, so a web-alpha phase doesn't quietly reach for a proxy under deadline pressure.
4. **The product-fit inversion**: every live-API-reachable social metric is a social-validation number the product's own thesis refuses. *Phase implication:* any phase that ships a youth-media widget needs a manifest-review gate (follower/subscriber/likes-received ban) before the widget is mergeable, not just a design-review note.
5. **Plaid Investments bills monthly "as long as a valid `access_token` exists," including on abandoned connections**, and calling the Transactions endpoint silently also activates the Holdings subscription. *Phase implication:* when the Plaid/SnapTrade phase (M3) is planned, it must include `/item/remove` on connector deletion and on a configured dormancy threshold as first-class scope, not a later COGS cleanup ticket.

## Confidence assessment

| Area | Confidence | Notes |
|---|---|---|
| Youth-media API surfaces | HIGH | Verified against official docs for all five platforms |
| Youth-media export retention | MEDIUM | Instagram's ~6–13-day export window is a secondary-source claim, explicitly flagged as the weakest claim in YOUTH-MEDIA.md — needs empirical verification before the normalizer is specified |
| YouTube ToS-vs-Takeout legal question | LOW–MEDIUM | Requires counsel; do not build retention logic on either assumption yet |
| Fintech CORS/transport mechanics | HIGH | Measured first-hand 2026-12-14 against 24 endpoints; perishable — re-measure before each release |
| Aggregator pricing (Plaid Investments, SnapTrade production rates) | MEDIUM | Plaid publishes no Investments dollar figure; SnapTrade's published pricing is solid but device-grant public-client eligibility needs direct vendor contact |
| Regulatory posture (GLBA, money transmission, Advisers Act) | MEDIUM-HIGH | Grounded in primary legal sources but not counsel-reviewed |

**Overall:** MEDIUM-HIGH. Both files are execution-ready for the web-alpha slice identified above; the open items (counsel question, SnapTrade vendor contact, Instagram export measurement, minor-user/age-gating research) are correctly deferred rather than guessed at, and are listed as explicit gaps in each source file rather than silently assumed.

### Gaps to address during planning

- **Minor-user/age-gating across all youth-media connectors** — flagged in YOUTH-MEDIA.md as needing its own research pass; COPPA, platform teen-account rules, and the Data Portability API's under-18 exclusion all interact. Do not fold into a connector phase without this.
- **SnapTrade device-authorization public-client eligibility** — ask the vendor directly; if available, it is the best-shaped brokerage auth in the landscape (no secret, no relay, read-only by construction).
- **Robinhood Crypto Trading API read-only credential scoping** — reported in docs, must be confirmed in the credentials portal UI before certification.
- **Aggregator cost drift through 2027** — JPMorgan's 2025 fee regime plus an enjoined, unresolved §1033 rule mean finance-tier unit economics should be priced with headroom, not against today's numbers.

## Sources

Aggregated from the two source documents; see `.planning/research/YOUTH-MEDIA.md` and `.planning/research/FINTECH.md` for full citation lists (official platform docs for all youth-media platforms and all crypto/brokerage APIs, first-hand CORS measurement dated 2026-12-14, and secondary sources explicitly marked MEDIUM confidence where no primary source exists).

---
*Research completed: 2026-12-14*
*Ready for roadmap: yes*
