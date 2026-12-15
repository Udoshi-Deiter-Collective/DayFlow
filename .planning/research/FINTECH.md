# Fintech connector landscape — investing & crypto

**Scope:** Which investing/crypto platforms a consumer personal dashboard can legitimately read a user's **own** holdings, balances, trades and performance from, as of December 2026 — plus which market-data sources fit the keyless/free/metered catalog in [`docs/DATA_SOURCES.md`](../../docs/DATA_SOURCES.md).
**Researched:** 2026-12-14
**Overall confidence:** MEDIUM-HIGH. Auth models, scopes and rate limits are verified against primary docs. Aggregator pricing is partly sales-gated and therefore MEDIUM at best. **CORS behaviour was measured first-hand on 2026-12-14** (see [Measured transport facts](#measured-transport-facts-2026-12-14)) and is the single most decision-relevant finding in this document.

**One-paragraph answer.** Three families are viable and they are *not* interchangeable. (1) **Aggregators** — SnapTrade and Plaid — are the only way to read a mainstream US brokerage (Fidelity, Schwab, Vanguard, Robinhood equities); both are relay-only and 🔴, but **SnapTrade's `read`-scope OAuth plus its free "Personal" tier is materially cheaper and better-shaped for this product than Plaid Investments**, and should displace Plaid as the finance connector of record for *investments* (Plaid stays for banking). (2) **Crypto exchanges** via user-supplied read-only API keys are the cleanest fit philosophically — the user mints a key that *physically cannot trade* — but **only Gemini is callable from a browser**; Coinbase, Kraken, Binance.US and Robinhood all refuse cross-origin requests, so those connectors are Tauri/mobile-era (M2/M3), not web-alpha. (3) **Self-custody address/xpub watching** is keyless, CORS-clean, device-direct and ships today — it is the one fintech surface that belongs in Tier A with no cost line at all. For market data, the correct first move is to **not buy any**: the broker supplies prices with the holdings, and for everything else crypto spot is free and keyless while equity quotes are the only genuinely expensive thing on the board.

---

## Verdict table

**Legend** — Cost: 🟢 no key · 🟡 free tier, signup · 🔴 metered/paid. Path: `device` = fetched from the user's machine; `relay` = brokered; `device*` = device-direct on Tauri/React Native only, **blocked in the web PWA by CORS**.

### Personal holdings & positions

| Source | Verdict | Path | Cost | Read-only enforcement | Conf. |
|---|---|---|---|---|:-:|
| **SnapTrade — OAuth `read` scope** (45+ brokers incl. Fidelity, Schwab, Robinhood, Webull, Public, eToro, moomoo) | **Tier A candidate — recommended primary for investments** | relay (confidential client; secret must not ship in a client) | 🔴 $100/mo platform + $1/connected user/mo (Daily, read-only) | Scope-level: request `read`, never `trade`; Daily tier **has no trading capability at all** | MED-HIGH |
| **SnapTrade — Personal API key** (user's own key, ≤20 connections, free) | **Tier A candidate — BYO-key escape hatch, ships on web** | device (CORS verified) | 🟢 free to the user | Key accesses only that user's accounts; 10 req/min per account | MEDIUM |
| **SnapTrade — OAuth device grant** (public client, read-only) | Tier A candidate **pending vendor confirmation** that third parties may register a device-grant public client | device | 🔴 platform fee | "Device tokens currently grant read access only" | LOW-MED |
| **Plaid Investments — Holdings** | Tier B (PRD already places finance at M3) | relay + webhook (no CORS; server secret required) | 🔴 recurring **monthly subscription per Item**, bills while the `access_token` lives | Product has no write surface; WH-144 safe | HIGH mechanics / MED price |
| **Plaid Investments — Transactions** | Tier B — **separate** monthly subscription that *also* activates Holdings | relay | 🔴 stacks on Holdings | same | HIGH |
| **MX · Mastercard Open Banking (Finicity) · Akoya · Yodlee** | **Infeasible for v1** — no self-serve production pricing, enterprise contracting, no device-direct story | relay | 🔴 | n/a | MEDIUM |
| **Robinhood — equities** | **Infeasible — no official API exists.** Only aggregator access (Plaid/SnapTrade) | — | — | n/a | HIGH |
| **Robinhood — Crypto Trading API** (user's own `rh-api-…` credential) | Tier B, desktop/mobile only | device* | 🟡 | Per-credential permissions; a read-only credential cannot place orders. **Verify in the credentials portal before shipping** | MEDIUM |

### Crypto exchanges (user-supplied read-only keys)

| Source | Verdict | Path | Cost | Read-only enforcement | Conf. |
|---|---|---|---|---|:-:|
| **Gemini — Auditor role key** | **Tier A candidate — the only exchange that works in the web PWA** | **device** (private endpoints return CORS headers — measured) | 🟡 | Exchange-enforced at role level; Auditor is read-only and **cannot be combined** with other roles | HIGH |
| **Coinbase App API v2** + user's CDP key, **View** permission only | Tier B, desktop/mobile only | device* | 🟡 | CDP key permission model: View / Trade / Transfer / Receive — grant View alone | HIGH |
| **Coinbase OAuth ("Sign in with Coinbase")** | **Infeasible now** — "OAuth client creation is limited to approved partners and is not self-serve" | relay | 🟡 | `wallet:accounts:read`, `wallet:transactions:read` exist and are correct — if we could get a client | HIGH |
| **Kraken** — `Query funds` + `Query ledger entries` only | Tier B, desktop/mobile only | device* | 🟡 | Per-permission toggles; balance needs only `Query funds` | HIGH |
| **Binance.US** — read-only HMAC key | Tier B, desktop/mobile only | device* | 🟡 | Keys created **without** an IP allowlist are read-capable only, enforced server-side | MED-HIGH |
| **Binance.com (global)** | **Infeasible for a US-operated product** — returns HTTP 451 to US IPs (measured) | — | — | n/a | HIGH |

### Self-custody watching (public chains)

| Source | Verdict | Path | Cost | Notes | Conf. |
|---|---|---|---|---|:-:|
| **Blockstream Esplora** (`blockstream.info/api`) | **Tier A candidate** | device (`ACAO: *`) | 🟢 | Keyless; ~50 req/s public ceiling; self-hostable; managed tier offers 500k req/mo free | HIGH |
| **mempool.space** incl. watch-only `/wallet` (xpub/ypub/zpub, descriptors) | **Tier A candidate** | device (`ACAO: *`) | 🟢 | **Only free source with native xpub support** alongside Blockchair. Rate limits undisclosed → pace at 500 ms, back off on 429 | MED-HIGH |
| **Blockchair** (xpub/zpub, multi-chain) | Tier B fallback | device (`ACAO: *`) | 🟢→🔴 | ~1,000 calls/day keyless, then ~$1/1,000 | MEDIUM |
| **Etherscan API V2** (EVM, `chainid` param) | **Tier A candidate, BYO-key** | device (`ACAO: *`) | 🟡 | Free: 3 calls/s, 100k calls/day, **selected chains only**; Base/OP/BNB/Avalanche are paid-only. No overage on free — requests hard-block | HIGH |
| **Blockscout** (`eth.blockscout.com/api/v2`) | **Tier A candidate — keyless EVM fallback** | device (`ACAO: *`) | 🟢 | Open-source, self-hostable, per-chain instances | MED-HIGH |
| **Solana public RPC** (`api.mainnet-beta.solana.com`) | **Tier A candidate at low cadence only** | device (CORS verified for POST) | 🟢 | 100 req/10 s per IP, 40 req/10 s per method; explicitly "not for production" → treat as best-effort with a BYO-key upgrade path | HIGH |
| **Helius / Alchemy free tiers** | Tier B, BYO-key upgrade for Solana/EVM | device | 🟡 | ~1M credits/mo (Helius), 30M CU (Alchemy) | MEDIUM |

### Market data

| Source | Verdict | Path | Cost | Licensing reality | Conf. |
|---|---|---|---|---|:-:|
| **Broker-supplied prices inside holdings** (SnapTrade / Plaid) | **Tier A — the default. Buy no quote feed for held positions.** | inherits connector | included | SnapTrade: market data "may only be used to serve the End User for which that data is licensed by their broker" and **"cannot be stored, resold, or redistributed"** → price-derived signals need a short `ttlSeconds` | HIGH |
| **CoinGecko Demo, user's own key** | **Tier A candidate (BYO-key)** | device (`ACAO: *`) | 🟢→🟡 | Demo = 10k credits/mo, 100 calls/min (raised from 30 on 2026-05-17), **attribution required, no commercial licence** — BYO-key keeps the licence between user and CoinGecko | HIGH |
| **CoinGecko Basic** (if *we* serve prices) | Tier B | relay | 🔴 $35/mo (100k credits, 300/min) — Analyst $129/mo | First tier carrying a commercial licence; attribution still required | HIGH |
| **Coinbase `/v2/prices/*/spot`, Coinbase Exchange ticker/candles, Kraken public, Binance.US public, CoinPaprika** | **Tier A candidate — keyless crypto spot** | device (all `ACAO: *` or origin-reflecting — measured) | 🟢 | Use 2–3 redundantly; none is contractually guaranteed. Attribution + ToS review per source before certification | HIGH transport / MED terms |
| **Frankfurter** (ECB reference FX) | **Tier A candidate** | device (`ACAO: *`) | 🟢 | ECB public data; note `api.frankfurter.app` now 301s → use `api.frankfurter.dev/v1` | HIGH |
| **FRED** (Treasuries, CPI, unemployment, FX) | Tier B | **relay only — no CORS** | 🟡 | 120 req/min, free key. **Trap: `SP500` and `VIXCLS` are third-party copyrighted and not redistributable.** Stick to Treasury/CPI/employment series | HIGH |
| **Alpha Vantage (25 req/day) · Finnhub · Twelve Data (800/day) · Tiingo · Polygon/Massive · Alpaca IEX** | **Infeasible as a shipped first-party connector** — every free tier is personal/non-commercial. Viable *only* as BYO-key under the generic-REST connector | device BYO | 🟡→🔴 | Paid plans grant commercial rights; Alpaca requires 30 days' written notice before exposing content in a distributed app | MED-HIGH |
| **Yahoo Finance (`yfinance` endpoints)** | **Infeasible — Tier C.** No official API since 2017; ToS forbids automated collection; redistribution adds licensing exposure | — | — | Shipping this would make `CONTRIBUTING.md` §1.4 a dead letter by analogy | HIGH |
| **stooq** | **Infeasible.** "Intended solely for personal use. Any commercial use is prohibited"; redistribution barred (§5.3); CSV now key-gated as of March 2026 | — | — | Could only ever be a user-configured generic-REST source | MEDIUM |
| **IEX Cloud** | Dead — shut down August 2024. Recorded so it is not revisited | — | — | — | HIGH |

---

## Measured transport facts (2026-12-14)

Run first-hand with `curl` from a US residential IP, sending `Origin: https://app.widgethub.test`. **This table decides which fintech connectors can ship in the web alpha.** Re-measure before each release; CORS policy is not a contract.

| Endpoint | Status | `Access-Control-Allow-Origin` | Browser-callable? |
|---|---|---|---|
| `api.coingecko.com/api/v3/simple/price` | 200 | `*` | **yes** |
| `blockstream.info/api/blocks/tip/height` | 200 | `*` | **yes** |
| `mempool.space/api/blocks/tip/height` | 200 | `*` | **yes** |
| `api.etherscan.io/v2/api` | 200 | `*` (allow-headers: `Content-Type`) | **yes** |
| `eth.blockscout.com/api/v2/stats` | 200 | `*` | **yes** |
| `api.mainnet-beta.solana.com` (OPTIONS→POST) | 200 | reflects origin; allows `content-type` | **yes** |
| `api.frankfurter.dev/v1/latest` | 200 | `*` | **yes** |
| `api.coinbase.com/v2/prices/BTC-USD/spot` | 200 | `*` | **yes** |
| `api.exchange.coinbase.com/products/BTC-USD/{ticker,candles}` | 200 | `*` | **yes** |
| `api.kraken.com/0/public/{Ticker,OHLC}` | 200 | reflects origin | **yes** |
| `api.binance.us/api/v3/ping` | 200 | `*` | **yes** |
| `api.coinpaprika.com/v1/tickers/*` · `api.blockchair.com/*` | 200 | `*` | **yes** |
| **`api.gemini.com/v1/balances`** (OPTIONS, POST, `x-gemini-apikey`) | 200 | reflects origin; **allow-headers includes all three Gemini auth headers** | **yes — private endpoint** |
| `api.snaptrade.com/api/v1/accounts` (OPTIONS, GET, `authorization`) | 200 | reflects origin; allow-headers include `authorization` | **yes** (Bearer/Personal-key path; `signature` is *not* allowed, so commercial HMAC auth is not) |
| `api.coinbase.com/api/v3/brokerage/accounts` (OPTIONS) | 200 | **absent** (allow-headers present but no ACAO) | **no** |
| `api.kraken.com/0/private/Balance` (OPTIONS) | 404 | absent | **no** |
| `api.binance.us/api/v3/account` (OPTIONS, `x-mbx-apikey`) | 204 | `*` but **no `access-control-allow-headers`** → the key header cannot be sent | **no** |
| `trading.robinhood.com/api/v1/crypto/trading/accounts/` (OPTIONS) | 400 | absent | **no** |
| `api.binance.com/api/v3/ticker/price` | **451** | absent | **no — geo-blocked** |
| `api.stlouisfed.org/fred/...` | 400 (bad key) | absent | **no** |
| `production.plaid.com/investments/holdings/get` (OPTIONS) | 404 | absent | **no** |
| `api.coincap.io/v2/assets/*` | no response | — | **dead** (v2 sunset) |

**Consequence, stated plainly.** The PRD's normative "prefer device-direct" rule does not fail on terms for crypto exchanges — it fails on a browser security mechanism. Four of five exchanges are device-direct-legal and device-direct-*impossible on web*. They become device-direct the moment the Tauri client (M2) or React Native client (M3) exists, because neither enforces CORS. **Do not solve this with a CORS proxy at the relay:** a proxy that forwards a signed exchange request necessarily handles the user's API key in transit, which converts a zero-custody design into a credential-handling one for no capability gain over waiting for M2.

---

## Brokerage aggregation

### Plaid Investments — what it actually covers

Verified against Plaid's own product and billing docs (HIGH):

- **Data:** `/investments/holdings/get` returns holdings (shares, cost basis, **tax-lot arrays** with cost basis, purchase price and purchase date where the institution supplies them) plus securities (name, ticker, price). `/investments/transactions/get` returns up to **24 months** of investment transactions. `/investments/refresh` is a paid per-request add-on.
- **Freshness:** Plaid checks at least daily on market days, up to 2–4×/day. Webhooks `HOLDINGS: DEFAULT_UPDATE`, `INVESTMENTS_TRANSACTIONS: DEFAULT_UPDATE`, `INVESTMENTS_TRANSACTIONS: HISTORICAL_UPDATE`.
- **Coverage:** 3,200+ US/CA institutions by default. A 2026-12-02 public coverage export shows Investments supported for **Charles Schwab, Fidelity, Vanguard, Robinhood, Interactive Brokers – US, and E\*TRADE from Morgan Stanley**. Fidelity requires an access request (~4 weeks on Growth/Custom; self-request on Pay-as-you-go); Schwab ~5 business days. The micro-investing cohort — **Acorns, Stash, Public, M1** — is inside Plaid's institution list, which matters for the youth question below.
- **Billing shape (this is the part people get wrong):** Investments is a **recurring monthly subscription per Item**, charged "as long as a valid `access_token` exists" — *including for a user who connected once and never returned*. **Holdings and Investments Transactions are two separate subscriptions**, and calling the transactions endpoint also activates Holdings. Plaid publishes **no dollar figures**; per-product rates appear in the Dashboard only after a Production access request. Secondary sources (PriceLevel/Vendr-derived, Dec 2026) put Transactions at ~$0.25/Item/mo and Auth at $1.00–1.25 one-time; no credible public Investments figure exists. **The PRD's $0.30–1.80/Item/mo planning band is still the right assumption** — treat it as unvalidated until a Production quote lands.
- **Free runway:** the Trial plan allows **10 Production Items at no cost**, and it includes Investments. That is enough for a dogfood/alpha cohort and nothing more.

### SnapTrade — why it should displace Plaid for *investments*

SnapTrade is brokerage-native where Plaid is bank-native, and its commercial shape fits a privacy-first consumer product far better (MEDIUM-HIGH):

- **Pricing is published.** Build: free, ≤5 connections, real-time + trading. **Launch: $100/mo platform fee; "Daily" delivery is read-only at $1 per connected user/month with the first 100 users included**; "Real-time" is $2/user/mo and includes trading. Manual Sync on Daily is $0.05/refresh. Tax Lots is $0.50/eligible connected user/mo. OAuth-connected users are free "for a limited time."
- **The Daily tier is structurally read-only** — trading is not merely unrequested, it is not part of the product. For WH-144 that is a stronger guarantee than a scope we promise not to ask for.
- **Billing is per connected *user*, not per connection** — a user with six brokerages costs the same as one with one. Plaid's per-Item meter punishes exactly the users a net-worth board serves best.
- **Coverage complements Plaid**: 45+ integrations (16 read-and-trade, 24 read-only as of 2026-09-13) including **eToro, moomoo, Public and Webull** — brokers banking aggregators typically miss — plus Fidelity, Schwab, Robinhood, and crypto venues (Coinbase, Kraken, Binance). **Vanguard, Cash App, Acorns and Stash are not named** → Plaid remains necessary for those.
- **Scopes:** `openid`, `profile`, `email`, `read`, `trade` (beta), `webhook`. **`read` is mandatory in every request; identity-only grants are not offered.** We request `read` (+`webhook` if we use it) and never `trade`.
- **Auth, and the catch.** OAuth apps are **confidential clients** — PKCE S256 *and* a client secret, with explicit instruction not to embed the secret "in browser JavaScript, a mobile app, a desktop app, or a distributed CLI." That forces the OAuth path to the relay (M2). **Two device-direct alternatives exist:**
  1. **Personal API key** — SnapTrade Personal is *free* for individuals, supports up to 20 brokerage connections, and issues a key that reaches only that person's accounts. `api.snaptrade.com` returns CORS headers permitting `authorization`, so **this ships on the web PWA today** as a BYO-key connector. Rate limits: 250 req/min per client, **10 req/min per account (enforced for Personal users)**.
  2. **OAuth device authorization grant** against a pre-registered **public** client, where "device tokens currently grant read access only." If SnapTrade will let WidgetHub register such a client, this is the single best-shaped brokerage auth path in the entire landscape: no secret, no relay, read-only by construction. **Open question — ask SnapTrade directly.**
- **Terms constraints that become engineering requirements:** market data "may only be used to serve the End User for which that data is licensed by their broker" and **"cannot be stored, resold, or redistributed"**; end-user data must be deleted on request from the user *or* SnapTrade; API keys and end-user data "must be securely stored and encrypted in transit and at rest"; breach notification within 24 hours; end users must be told they are using a third-party service and must accept SnapTrade's terms. Liability is capped at **max($100, trailing-12-month fees)** — i.e. effectively nil.

### Everyone else

- **MX, Mastercard Open Banking (Finicity), Akoya, Yodlee:** all support investment account types; **none publishes production pricing** — every quote routes through sales, and Akoya splits Standard/Enterprise at 10,000 monthly connections without naming a price. Sandboxes are self-serve; production is vetted. For a bootstrapped open-core product with a device-direct bias, these are a worse Plaid: same relay requirement, same opaque cost, less consumer-brokerage coverage. **Infeasible for v1; revisit only if a specific institution is reachable no other way.**
- **Robinhood equities:** there is no official API and there never has been. `robin-stocks` and friends drive Robinhood's private OAuth2 with device-approval MFA — that is credential-adjacent automation of a session, squarely inside `CONTRIBUTING.md` §1.4 territory. **Do not.** Robinhood equities are reachable *only* via Plaid or SnapTrade, both of which Robinhood officially supports.
- **Robinhood Crypto Trading API** (launched May 2024) is real and official: credentials from the Robinhood API Credentials Portal, endpoints for crypto accounts, holdings, orders, products and quotes. Secondary sources report **per-credential permissions including read-only**, and withdrawals/external transfers are not exposed via API at all. Browser-blocked (measured), so desktop/mobile only, and the read-only scoping must be confirmed in the portal UI before it passes certification.

### Aggregation's moving ground (affects COGS forecasts, not feasibility)

In July 2025 **JPMorgan Chase began charging aggregators for data access** — historically free — with press estimates near **$300M/yr for Plaid alone**; by mid-November 2025 Chase had signed updated contracts covering >95% of its data pulls (Plaid, Yodlee, Morningstar, Akoya). The **CFPB §1033 rule is enjoined, not vacated**: the October 2024 rule is barred from enforcement pending reconsideration, a new NPRM has sat at OIRA since 2026-08-06, and a final rule is unlikely before 2027 — including on the question of whether data-access fees are permitted at all. **Planning implication: assume aggregator unit costs drift upward through 2027, and avoid designing the product so that the paid finance tier only works if Plaid stays cheap.** Self-custody and BYO-key exchange paths carry zero exposure to this fight, which is a second reason to ship them first.

---

## Crypto exchanges

### The pattern: user-supplied read-only API keys

This is the strongest fit for WidgetHub's architecture of anything in this document, and it is worth naming why precisely.

**Safety.** The guarantee is *server-side and structural*, not a promise in our code. A Gemini Auditor key, a Coinbase CDP key with only **View**, a Kraken key with only `Query funds`, or a Binance.US key minted without an IP allowlist **cannot place an order or move a coin** no matter what software holds it. Compare an OAuth token carrying a trade scope we politely decline to use: the first is a capability bound; the second is a policy. WH-144 wants the first.

**What it still does not protect against.** A read-only key is a **disclosure** credential: it exposes balances, full trade history and in some cases deposit addresses. Leak it and the user's holdings are public; combined with their identity that is a physical-safety issue in the crypto threat model, not just a privacy one. Three mitigations are non-negotiable:
1. Keys live in the **device keystore**, never in the signals DB, never in `localStorage`, and never in a sync payload. The PRD's §14.2 "what does not sync" list must name exchange credentials explicitly.
2. The connect UI must state, in the flow and not in a help page, *exactly which permission toggles to leave off*, with the exchange's own wording. Showing a screenshot of the right toggle state is the highest-leverage UX in the whole fintech area.
3. Where the exchange supports **IP allowlisting and key expiry**, surface it as a recommendation (Gemini expires unused keys after 180 days — that is a *feature*, and the reconnect path must treat expiry as `stalled` with a reconnect action, per the certification checklist).

**ToS posture.** Exchanges permit this and disclaim it. Coinbase's user agreement is representative: granting a third party permission "does not relieve you of your responsibilities," the user is "fully responsible for all acts or omissions of any third party with access" and indemnifies Coinbase. Coinbase's *Developer Platform* ToS separately prohibits sharing data with third parties without written authorization — which is why the key must be **minted by the user, under the user's own account, feeding software the user runs locally**. In that framing WidgetHub is not a data recipient at all; the data never leaves the machine. That is a defensible reading and it is also the only reading consistent with the privacy claim in `PRIVACY.md`. **It stops being defensible the moment a relay touches these keys** — another reason not to proxy.

### Per-exchange

| Exchange | Read-only mechanism | Transport | Verdict |
|---|---|---|---|
| **Gemini** | **Auditor** role — read-only, cannot be combined with other roles; permits balances, order status, deposit/withdrawal history, deposit addresses, active orders, trade volume, past trades, Master Group accounts. Keys expire after 180 days unused | **Browser-callable (measured).** `POST /v1/balances` preflight returns the origin plus allow-headers for all three `x-gemini-*` auth headers | **Tier A candidate.** The reference implementation for the whole exchange family — build it first and let it prove the pattern on web |
| **Coinbase** | CDP API key with **View** only (View / Trade / Transfer / Receive). Legacy 16/32-char keys were expired 2025-02-05; CDP ECDSA keys (64/128-char) are the only option. `/v2/accounts` is the right endpoint for a consumer dashboard (covers all wallets, not just the trading portfolio) | **Blocked.** `/api/v3/brokerage/*` preflight returns allow-headers but **no ACAO** — a long-standing, acknowledged gap. Signing is browser-feasible via WebCrypto; CORS is the wall | **Tier B — device-direct on Tauri/RN (M2/M3).** Largest US retail base, so this is the highest-value M2 connector |
| **Coinbase OAuth** | `wallet:accounts:read`, `wallet:transactions:read`, `wallet:user:read`, `wallet:buys:read`, `wallet:sells:read`, PKCE encouraged — technically ideal | n/a | **Infeasible today.** "OAuth client creation is limited to approved partners and is not self-serve." Submit the developer-interest form and treat approval as a bonus, never a dependency |
| **Kraken** | Per-permission key toggles; balances need only **`Query funds`** (`Balance`, `BalanceEx`, `TradeBalance`); add `Query ledger entries` for history. Leave every order/funding permission off | **Blocked.** `OPTIONS /0/private/Balance` → 404, no CORS. Public endpoints *do* reflect origin | **Tier B — desktop/mobile** |
| **Binance.US** | Keys default to Enable Read; since 2023-01-30 a key created **without an IP allowlist can only read**, enforced before the request is evaluated. USD rails were restored 2025-02-19, so the venue is live again. Note the August 2026 retirement of older market endpoints in favour of v3 | **Blocked** — `OPTIONS /api/v3/account` returns `ACAO: *` but omits `access-control-allow-headers`, so the browser will not send `x-mbx-apikey` | **Tier B — desktop/mobile.** Lower priority than Coinbase/Kraken on US share |
| **Binance.com (global)** | n/a | **HTTP 451 from US IPs (measured)** | **Tier C — infeasible for a US-operated product.** Record it so it is not revisited |
| **Robinhood Crypto** | Per-credential permissions; read-only credentials reported; no withdrawal/transfer surface in the API at all | **Blocked** (400 on preflight, no CORS) | **Tier B — desktop/mobile**, after read-only scoping is confirmed first-hand |

---

## Self-custody watching

**This is the fintech surface that ships in the web alpha.** Keyless, CORS-clean, no credential of any kind, no cost line, no regulatory surface, and disproportionately relevant to the younger cohort the mandate targets. It also has the cleanest honesty story: a watched address is public information the user is choosing to point at.

**Design shape.**
- **Input is a watch-only public identifier** — address, `xpub`/`ypub`/`zpub`, or an output descriptor. Private keys and seed phrases are **never** accepted; the input field must reject anything that parses as a secret and say why. Treat "paste your seed phrase" as a phishing pattern we refuse to teach.
- **BTC:** `mempool.space` is the recommendation because it is the only free source with **native xpub/descriptor watch-only support** (`/wallet`, supports `xpub`/`ypub`/`zpub` and testnet variants) — address-only watching silently under-reports any HD wallet, which is a correctness bug, not a limitation. **Blockstream Esplora** is the second source and the failover (keyless, `ACAO: *`, ~50 req/s, self-hostable, managed tier with 500k free req/mo). **Blockchair** covers xpub across many chains at ~1,000 keyless calls/day. mempool.space publishes no rate limit → pace requests at 500 ms, honour 429 with backoff and jitter, and open the circuit before the ban, per §15.2 and the certification checklist. Both are self-hostable, so the Home-Assistant-style "point at your own node" option is real and should be offered.
- **EVM:** **Etherscan V2** with the user's own free key (one key, `chainid` parameter, 53 of 62 chains free; 3 calls/s, 100k/day, **hard block on cap — no overage on free**; Base/OP/BNB/Avalanche moved paid-only in 2026). **Blockscout** is the keyless fallback and the right default for a user unwilling to sign up for anything. Token balances need an explicit allowlist of contracts — do not enumerate every airdropped token, which is both a rate-limit and a scam-exposure problem (Blockscout's `show-scam-tokens` header exists for a reason).
- **SOL:** public RPC is CORS-clean and free but capped at 100 req/10 s per IP and documented as "not intended for production." Ship it as the default with a **BYO-key upgrade field** (Helius ~1M credits/mo, Alchemy 30M CU) and a visible degradation state rather than a silent stall.
- **Valuation:** quantities come from the chain; fiat value comes from the price layer below. Keep them as **separate signals with separate confidences** — the chain balance is a measurement, the fiat value is a derived estimate, and §8.7 renders that difference.

**The keyed-source rule this forces.** Etherscan, CoinGecko Demo, Helius and Alpha Vantage are all 🟡. **A 🟡 source fetched device-direct must use the *user's own* key.** Shipping a shared WidgetHub key inside a client binary publishes it, burns the quota for every user at once, and in most cases breaches the provider's terms. This is a general rule, not a crypto one, and it belongs in the certification checklist.

---

## Market data

### Four observations that collapse the problem

**1. For held positions you do not need a market-data vendor.** Both SnapTrade and Plaid return security prices alongside holdings. Every widget below that concerns the user's own portfolio — value vs cost basis, allocation vs target, concentration, contribution pace — is computable from the connector payload with zero additional licensing. A quote feed is only required for **watchlists of things the user does not hold**. That reframing turns the PRD's 🔴 "Market data (equities, FX, crypto) — redistribution licensing is the hard part" line from a blocker into an optional, deferrable feature.

**2. Crypto prices are effectively free and keyless; equity quotes are the expensive thing.** Coinbase spot, Coinbase Exchange ticker/candles, Kraken public, Binance.US public and CoinPaprika all answer keyless with permissive CORS (measured). Use **two or three redundantly** with median reconciliation — none is contractually promised to us, and a single free crypto endpoint is a single point of board failure.

**3. Every free equity tier is non-commercial, and that is categorical.** Alpha Vantage (25 req/day), Finnhub, Twelve Data (800/day), Tiingo, Polygon/Massive, Alpaca IEX — all restrict free use to personal/internal/non-commercial, with commercial rights behind paid plans. Alpaca additionally requires **30 days' advance written notice** before content appears in a distributed user application. **None of these can be a shipped first-party connector.** They can only appear as BYO-key configurations of the generic-REST connector, where the user holds the licence. If a first-party equity quote connector is ever wanted, budget for a paid plan with explicit display rights, prefer **delayed** data (cheaper, far looser licensing), and label the delay in the widget — WidgetHub already has the vocabulary for that in §8.7.

**4. Index levels are a licensing trap that looks like a free lunch.** FRED is free, generous (120 req/min) and authoritative — and its `SP500` and `VIXCLS` series are third-party copyrighted with redistribution prohibited (S&P Dow Jones Indices; Cboe). A "Market pulse" widget rendering the S&P 500 from FRED is a licensing problem wearing a public-sector costume. **Confine FRED usage to genuinely public-domain US-government series** (`DGS10`, `T10Y2Y`, `CPIAUCSL`, `UNRATE`, `DEXUSEU`) — which, notably, make a *better* "market pulse" for a state-ordered board than an index tick does, because rates and inflation actually have personal baselines. FRED has no CORS, so it is relay-only.

### Certifiable now vs not

| Certifiable under the checklist today | Not certifiable |
|---|---|
| Broker-supplied prices (inside SnapTrade/Plaid payloads, with TTL) | Yahoo Finance endpoints — ToS forbids automated access |
| Keyless crypto spot: Coinbase, Kraken public, Binance.US public, CoinPaprika | stooq — personal use only, commercial prohibited, now key-gated |
| CoinGecko **BYO user Demo key** (attribution rendered in the widget detail view, per the Open-Meteo precedent) | CoinGecko Demo under a **shipped WidgetHub key** — no commercial licence, and a shared key in a client is a quota and terms breach |
| CoinGecko **Basic $35/mo** if we ever serve prices from the relay | Free tiers of Alpha Vantage / Finnhub / Twelve Data / Tiingo / Polygon / Alpaca as first-party connectors |
| Frankfurter (ECB FX), keyless, `ACAO: *` | FRED `SP500` / `VIXCLS` — copyrighted, non-redistributable |
| FRED public-domain macro series, via relay | Any real-time US equity quote without an exchange display agreement |

---

## Widget concepts

Nine concepts. Every one is **descriptive, never advisory** (§18.4), carries an explicit **comparator** (§8.3), uses one of the nine forms, and names its degradation. Where a concept could tip into advice, the refusal is stated — those refusals are the point, not decoration.

**Lexical rule for the whole area.** Finance widgets use *descriptive* verbs — is, was, moved, held, received, remains. They never use *directive* verbs — should, consider, rebalance, buy, sell, reduce, diversify, deploy. No widget may contain a projection ("at this rate you'll have…"), a recommendation, or a normative band label ("too concentrated", "underweight"). Qualitative bullet bands are labelled by *the user's own history* ("below your 1-year range" / "within it" / "above it"), never by a prescriptive judgement. This belongs in the SDK linter as a denylist, and the linter is where the guardrail survives contact with a community marketplace in M4.

| # | Widget | Form | Comparator | Reads from | Degradation |
|---|---|---|---|---|---|
| 1 | **Value vs cost basis** — "Account is $18,420; you put in $16,100." | Bullet (2) | **Total cost basis** as the target tick; background bands are the account's own 1-year range | Holdings + cost basis (SnapTrade/Plaid tax lots) | Stat tile with signed delta vs basis; then number + "vs cost basis" |
| 2 | **Allocation vs your target** — "Equities 68%; your target is 60%." | Flow/stream (7), max 7 classes then "Other" | **A target the user typed.** Ships with **no default target** — a shipped default allocation is advice | Holdings by asset class | Horizontal stacked bar; then the table twin |
| 3 | **A holding against its own 90-day band** — "NVDA moved 4.2% today; its 90-day typical day is ±1.1%." | Baseline band (5) | The security's own trailing-90-day IQR envelope | Price series from the connector payload or keyless crypto spot | Sparkband; then "4.2% vs ±1.1% typical" |
| 4 | **Crypto held, and what it's worth** — two small multiples, never one dual axis | Sparkband (4) ×2 | Each series against **its own** 90-day baseline envelope | Chain/exchange balance (measurement) + price (derived, `confidence < 1`) | Two stat tiles; then quantity + value |
| 5 | **Contribution pace** — "You added $350 this month; your 12-month median is $500." | Bullet (2) | Trailing-12-month **median** monthly net contribution (median, not mean — one bonus should not reset the baseline) | Investment transactions: deposits, recurring buys | Stat tile vs median; then the two numbers |
| 6 | **Uninvested cash share** — "14% of the account is cash; your 6-month median is 6%." | Stat tile + 12-point sparkline (1) | Own trailing-6-month median | Account balances vs holdings value | Number + "vs your 6-month median" |
| 7 | **Largest position share** — "Top holding is 22% of the account; your 1-year range is 14–24%." | Bullet (2) | **The user's own 1-year range** of this measure. Deliberately *not* an arc meter: a severity-coloured fill would assert that concentration is bad, which is a judgement we are not licensed to make | Holdings weights | Stat tile vs own range; then the numbers |
| 8 | **Income received** — "$212 in dividends and interest this quarter; $168 the same quarter last year." | Stat tile + sparkline (1) | Same period, prior year | Investment transactions: dividends, interest | Two numbers with the period named |
| 9 | **Connection freshness** — "Fidelity last refreshed 3 d ago · expected daily." | Status list (9), ≤5 rows | **Each connector's declared refresh interval** | Connector health metadata | Count-and-expand; then the table twin |

**Two concepts deliberately refused.**
- *"Portfolio drawdown vs market drawdown."* Comparing the user's return to an index is where a tracker starts implying a verdict on their choices, and it drags in index licensing (see FRED, above) to do it. Out.
- *Paper trading / simulated portfolios as an "engagement-ethical" education surface.* It is neither. It requires an execution surface (against WH-144's grain even when simulated), it is a different product with a different core loop, and the literature on gamified simulated trading in young users points the opposite way from §21.4. The honest youth-facing move is **widget 5 (contribution pace)** and **widget 9 (connection freshness)** — behaviour the user controls and data integrity they can trust — not a toy market. If a literacy surface is ever wanted, source descriptive public-domain content (SEC Investor.gov) as *content*, not as a simulated position.

---

## Regulatory posture

**US investment advice.** A read-only descriptive dashboard is not an investment adviser, but the protection does **not** come from the publisher's exclusion. *Lowe v. SEC* (472 U.S. 181, 1985) shields publications that are "general and impersonal," explicitly **"not adapted to any specific portfolio or any client's particular needs."** A widget rendering *this user's* holdings is by definition personalized — the exclusion is the wrong shield and citing it would be a mistake. **The actual shield is that WidgetHub does not advise at all:** no recommendation, no security-specific opinion, no projection, no "should." The Advisers Act reaches those who, for compensation, engage in the business of **advising others as to the value of securities or the advisability of investing in them**. Describing a balance against the user's own prior balance is neither. §18.4's "descriptive, never interpretive" rule is therefore not a style preference — **it is the entire regulatory argument, and the SDK linter's finance denylist is its enforcement mechanism.** The SEC Marketing Rule (206(4)-1) binds registered advisers only and does not reach us; it becomes relevant the instant anyone proposes a performance-comparison or testimonial feature.

**Peer disclosure language** (what comparable products actually say, as a floor not a ceiling):
- **Kubera:** not a registered financial adviser or broker-dealer; provides no personalized financial, investment, tax, legal or accounting advice; information is informational only and not a recommendation, solicitation or endorsement; decisions are the user's own.
- **Copilot Money:** a budgeting and tracking tool only — does not provide investment advice, execute trades or manage portfolios; investment tracking is informational only.
- **CoinStats:** content "does not represent investment advice, financial advice, trading advice, or any other type of advice" and should never be read as a recommendation or trading technique.
- **Delta (by eToro)** remains active and actively developed (v2026.4.0, ~Dec 2026) — useful as a feature and disclosure benchmark, not as evidence of a reusable API.

WidgetHub's version should be **shorter, placed in the widget detail view rather than only a legal page** (the Open-Meteo attribution precedent), and should additionally state what §18.4 already commits to and competitors mostly do not: **read-only, no payment or transfer initiation, ever**.

**Money transmission: no exposure, confirmed.** MTL triggers on receiving money or monetary value for transmission. A read-only dashboard holds no funds, custodies no keys, initiates no transfers, and — critically — accepts only *watch-only* public identifiers for self-custody. WH-144 is simultaneously the product's largest feature refusal and its cheapest compliance decision. **The refusal must stay structural**: no "connect to pay," no partner-funded transfer, no withdrawal-capable API key ever accepted.

**GLBA / FTC Safeguards Rule — the real US compliance cost, and it is architecture-dependent.** The FTC reads "financial institution" broadly, and data aggregators and consumer fintech apps significantly engaged in financial services fall inside the Safeguards Rule — which since May 2024 also carries breach-notification duties. The scope test turns on what *we* hold:
- **Device-direct, BYO-key, local-first** (Gemini, chain watching, SnapTrade Personal key) — no customer financial information ever reaches our infrastructure. Minimal footprint.
- **Relay holding Plaid/SnapTrade OAuth tokens** (M2) — squarely in scope: written security program, qualified individual, risk assessment, encryption, MFA, vendor oversight, incident response, breach reporting.
**This is a third independent reason to sequence fintech device-direct-first.** It is not merely privacy-elegant; it defers a named compliance program by a whole milestone.

**EU/UK.** Reading **payment accounts** in the EU/UK is an account information service requiring **AISP** registration (PSD2 Art. 33) or operating as the agent of an authorised TPP — Plaid is a registered AISP (FCA ref. 804718) and explicitly offers coverage under its own licence. **Investment accounts are outside PSD2's payment-account scope**, so brokerage/crypto aggregation does not itself trigger AISP — a useful asymmetry: the investing connectors are *easier* in Europe than the banking ones. PSD3/PSR reached political agreement 2025-11-27 with adoption expected 2026 and a ~21-month transition; nothing in it changes the read-only posture, but it is worth a watch item. Crypto exchange data via the user's own read-only key is not a regulated service in any jurisdiction surveyed.

---

## Pitfalls

**Critical.**

1. **Designing finance for the web alpha when four of five exchanges cannot be called from a browser.** The temptation, on discovering the CORS wall, is a relay proxy. That single decision would convert a zero-custody design into a credential-handling one, invalidate the "the key never leaves your device" claim, and pull GLBA Safeguards forward a milestone — all to deliver on web what M2 delivers for free. **Mitigation:** web alpha ships Gemini + self-custody + BYO-key market data. Coinbase/Kraken/Binance.US/Robinhood-crypto are M2 Tauri connectors, stated as such in the roadmap so nobody "fixes" it with a proxy.

2. **Retaining broker-supplied market data in the append-only signal store.** SnapTrade's terms say market data "cannot be stored, resold, or redistributed" and may only serve the end user it is licensed for. WidgetHub's defining property is an immutable, never-deleted signal log. These collide directly. **Mitigation:** split the payload at normalization — quantities, cost basis and transactions are *the user's own records* and persist; **security prices are stamped with a short `ttlSeconds` and garbage-collected by the §13.8 retention policy**. Derived values (portfolio value, P&L) are computed and stored as the user's own data. Golden-payload fixtures must include a price-TTL assertion or this regresses silently.

3. **Plaid Investments billing is a subscription on an abandoned connection.** Charges accrue monthly "as long as a valid `access_token` exists," and Holdings and Investments-Transactions are *two* subscriptions where calling the transactions endpoint silently activates both. A user who connects once and churns bills forever. **Mitigation:** proactive `/item/remove` on connector deletion *and* on prolonged inactivity, with the dormancy threshold a configured constant, not a hope; unit-cost telemetry per Item from day one; never enable Investments Transactions "because we might want history."

4. **A shipped API key inside a client binary.** Any 🟡 source fetched device-direct (Etherscan, CoinGecko, Helius, Alpha Vantage) with *our* key published in the bundle breaches terms, shares one quota across the whole user base, and gets the key revoked for everyone. **Mitigation:** make "device-direct + keyed ⇒ BYO-key only" a certification-checklist line item with no exception path.

5. **A default target allocation, or a severity-coloured concentration meter.** Either ships a normative judgement about how someone should invest, which is the advice line. The forms themselves can commit the violation — an arc meter's severity ramp *is* an assertion. **Mitigation:** widget 2 has no default target; widget 7 is a bullet against the user's own range, not a meter; the SDK linter denies directive verbs and prescriptive band labels in the finance category.

**Moderate.**

6. **xpub-blind address watching under-reports HD wallets.** A user pastes one receive address, sees a fraction of their balance, and concludes the product is broken — or worse, trusts the wrong number. **Mitigation:** accept xpub/descriptors via mempool.space `/wallet` or Blockchair from the start; if only a bare address is supplied, label the widget's coverage explicitly rather than implying completeness.

7. **Free-tier hard blocks masquerading as outages.** Etherscan's free tier blocks at 100k/day with **no overage**; Solana's public RPC bans abusers; mempool.space publishes no limit at all. A board that silently stops updating is worse than one that says it stopped. **Mitigation:** the existing `stalled` state plus circuit breaker, surfaced as a visible degradation with a BYO-key upgrade affordance — not a spinner.

8. **Gemini's 180-day unused-key expiry — and every other silent credential death.** **Mitigation:** the certification checklist already demands revocation surface as `stalled` with a reconnect action; finance connectors must have that path tested, not merely implemented.

9. **Non-commercial free tiers adopted during prototyping and never re-examined before launch.** Alpha Vantage/Finnhub/Twelve Data/Tiingo/Polygon/Alpaca all work beautifully in a prototype and all forbid what the prototype becomes. **Mitigation:** `DATA_SOURCES.md` records the licence class per row, and a release gate asserts no row is marked non-commercial.

10. **Aggregator cost drift.** Chase's 2025 fee regime, >95% of its pulls now under paid contracts, and an enjoined §1033 rule with the fee question reopened mean 2027 unit costs are genuinely unknown. **Mitigation:** price the finance tier with headroom; keep the zero-COGS paths (self-custody, BYO-key) as the product's floor so the paid tier is an upgrade rather than a dependency.

**Minor.**

11. `api.frankfurter.app` now 301s — cross-host redirects break the relay's egress allowlist and some fetch configurations. Pin `api.frankfurter.dev/v1`.
12. CoinCap v2 is dead (no response, measured); v3 requires a key. Remove from any candidate list.
13. Binance's August 2026 endpoint retirement in favour of v3 — any integration written against older market endpoints needs re-verification.
14. Etherscan moved Base, OP Mainnet, BNB Chain and Avalanche to paid-only in 2026. Blockscout is the keyless fallback for those chains specifically.
15. Coinbase legacy API keys were expired 2025-02-05 — documentation and third-party tutorials predating that are actively misleading about key formats (16/32 chars vs CDP's 64/128).

**Phase-specific research flags.**

| Phase topic | Flag | Why |
|---|---|---|
| First fintech connector (Gemini + self-custody) | **Low** — mechanics verified first-hand | CORS, scopes and endpoints measured 2026-12-14 |
| SnapTrade integration | **High — needs vendor contact** | Device-grant public-client eligibility, Personal-key terms for a distributed app, and whether "Daily" freshness suits a deviation-ranked board are all unresolved by documentation |
| Plaid Investments (M3) | **Medium** | Pricing is unpublished; the $0.30–1.80/Item/mo band is a planning assumption, not a quote |
| Relay-era finance (M2) | **High** | GLBA Safeguards program scope, token custody, breach reporting — a compliance workstream, not an engineering ticket |
| Equity quotes for non-held watchlists | **High** | Exchange display agreements and delayed-vs-real-time licensing; the only genuinely expensive data on the board |

---

## Sources

Accessed 2026-12-14 unless noted. Confidence reflects source authority, not how recently it was read.

**Primary — aggregators (HIGH)**
- Plaid, *Investments* product docs — endpoints, 24-month history, tax lots, webhooks, 3,200+ institutions, Fidelity/Schwab access timelines — https://plaid.com/docs/investments/
- Plaid, *Billing* docs — one-time vs subscription vs per-request; Investments Holdings and Investments Transactions as separate monthly per-Item subscriptions; Trial = 10 Production Items — https://plaid.com/docs/account/billing/
- Plaid, *Pricing* — plan structure; per-product rates disclosed only in Dashboard after Production request — https://plaid.com/pricing/
- Plaid, *Changelog* (Vanguard OAuth; Fidelity/Schwab access changes) — https://plaid.com/docs/changelog/
- Plaid, *PSD2/AISP* (FCA ref. 804718; agent model) — https://plaid.com/blog/aisp/
- SnapTrade, *Pricing* — Build/Launch/Custom; $100 platform fee; Daily $1/user read-only; Real-time $2/user with trading; Manual Sync $0.05; Tax Lots $0.50 — https://snaptrade.com/pricing
- SnapTrade, *Personal vs Commercial* — Personal is free; OAuth and Personal API key auth — https://docs.snaptrade.com/docs/personal-vs-commercial
- SnapTrade, *Authentication Methods* — https://docs.snaptrade.com/docs/authentication-methods
- SnapTrade, *Build an OAuth App* — six scopes; `read` mandatory; PKCE S256 **and** client secret required; secret must not ship in browser/mobile/desktop/CLI; production approval; ≤10 redirect URIs — https://docs.snaptrade.com/docs/oauth-apps
- SnapTrade, *Developer Terms of Use* — market data use/no-storage/no-redistribution; deletion on request; encryption at rest and in transit; 24-hour breach notice; $100 liability cap — https://snaptrade.com/developer-terms-of-use
- SnapTrade, *Brokerage API* — 45+ brokerages incl. eToro, moomoo, Public, Webull; Kraken/Binance/Coinbase — https://snaptrade.com/brokerage-api
- SnapTrade, *FAQ* — SOC 2 Type II; 45+ integrations; rate limits (250/min customer, 10/min per account for Personal); device tokens read-only — https://snaptrade.com/faq
- SnapTrade CLI (`@snaptrade/snaptrade-cli`, npm; `passiv/snaptrade-cli`, GitHub) — device-authorization grant against a pre-registered public client, "device tokens currently grant read access only"

**Primary — exchanges (HIGH)**
- Coinbase, *Coinbase App OAuth2 Overview* — "OAuth client creation is limited to approved partners and is not self-serve"; PKCE — https://docs.cdp.coinbase.com/coinbase-app/oauth2-integration/overview
- Coinbase, *Coinbase App OAuth2 Scopes* — `wallet:accounts:read`, `wallet:transactions:read`, `wallet:user:read`, `wallet:buys:read`, `wallet:sells:read` — https://docs.cdp.coinbase.com/coinbase-app/oauth2-integration/scopes
- Coinbase, *Coinbase App Authorization* — CDP API key permissions View / Trade / Transfer / Receive — https://docs.cdp.coinbase.com/coinbase-app/authentication-authorization/authorization
- Coinbase, *Legacy Keys* — legacy keys expired 2025-02-05; CDP ECDSA key formats — https://docs.cdp.coinbase.com/coinbase-app/authentication-authorization/legacy-keys
- Coinbase Cloud Forum — Advanced Trade API does not support CORS; backend proxy advised — https://forums.coinbasecloud.dev/t/cors-error-with-advanced-trade-api-but-not-with-sign-in-coinbase-api-using-oauth2/3548
- Coinbase, *User Agreement (US)* — third-party access: user remains responsible, indemnifies Coinbase — https://www.coinbase.com/legal/user_agreement/united_states
- Coinbase, *Developer Platform ToS* — no sharing of data with third parties without written authorization — https://www.coinbase.com/legal/developer-platform/terms-of-service
- Kraken, *API key permissions* — `Query funds` gates `Balance`/`BalanceEx`/`TradeBalance` — https://docs.kraken.com/exchange/guides/rest/api-keys
- Gemini, *Roles* — Auditor is read-only, cannot be combined; permitted reads enumerated — https://developer.gemini.com/roles
- Gemini Support, *How do I create an API key?* — 180-day unused-key expiry — https://support.gemini.com/hc/en-us/articles/360031080191
- Binance.US, *How to create an API key* — default Enable Read — https://support.binance.us/en/articles/9842800-how-to-create-an-api-key-on-binance-us
- Robinhood, *Crypto Trading API* support article + https://docs.robinhood.com/crypto/trading/ — crypto only; credentials portal; read endpoints for accounts/holdings/orders/products/quotes
- Robinhood Newsroom, 2024-05-30 — API launch — https://robinhood.com/us/en/newsroom/robinhood-crypto-trading-api/

**Primary — data sources (HIGH)**
- Etherscan, *Rate Limits* — Free 3 calls/s and 100k/day, "selected chains" only; daily-cap block as of 2026-11-03; no free overage — https://docs.etherscan.io/resources/rate-limits
- CoinGecko, *API Pricing* — Demo free (10k credits/mo, 100/min, attribution, no commercial licence); Basic $35/mo; Analyst $129/mo — https://www.coingecko.com/en/api/pricing
- FRED, *S&P 500 (SP500)* series page — S&P Dow Jones Indices copyright; reproduction prohibited without written permission — https://fred.stlouisfed.org/series/sp500
- Alpaca, *Terms and Conditions* — personal/non-commercial default; 30 days' advance written notice for distributed user applications — https://s3.amazonaws.com/files.alpaca.markets/disclosures/library/TermsAndConditions.pdf
- Tiingo, *Documentation* — Basic/Power are internal and personal use only; no redistribution — https://www.tiingo.com/documentation/
- Solana public RPC limits (100 req/10 s per IP; 40 req/10 s per method; "not intended for production") — corroborated across Chainstack, OnFinality, NowNodes provider documentation, 2026

**Primary — regulatory (HIGH)**
- *Lowe v. SEC*, 472 U.S. 181 (1985) — publisher's exclusion; "general and impersonal" requirement — https://caselaw.findlaw.com/court/us-supreme-court/472/181.html
- Cozen O'Connor, 2026 — §1033 compliance date: rule enjoined and under reconsideration — https://www.cozen.com/news-resources/publications/2026/section-1033-compliance-date-open-banking-rule-enjoined-and-under-reconsideration
- Paul Hastings — revised FTC Safeguards Rule breach-reporting for non-banking financial institutions (May 2024) — https://www.paulhastings.com/insights/ph-privacy/revised-ftc-safeguards-rule-brings-breach-reporting-obligations-to-non
- Orrick — fintechs as GLBA "financial institutions"; aggregators and consumer fintech apps in scope — https://www.orrick.com/en/Insights/2022/07/What-Fintech-Companies-Need-to-Know-About-Key-Federal-Privacy-Requirements
- Kubera legal — https://www.kubera.com/legal · CoinStats disclaimer — https://coinstats.app/disclaimer.html

**Secondary — pricing and market context (MEDIUM; corroborate before relying)**
- Forbes (Kauflin), 2025-07-21 and 2025-08-28 — JPMorgan aggregator data fees; ~$300M/yr Plaid estimate; fintech pricing response
- CNBC, 2025-07-28 — JPMorgan on aggregator API load
- FinTech Weekly / Open Banking Tracker, 2025–2026 — contracts covering >95% of Chase data pulls; CFPB reopening the fee question
- Activepieces, 2026-12-08 — Plaid per-product figures (PriceLevel/Vendr-derived): Auth $1.00–1.25 one-time, Transactions $0.25/mo, Balance $0.05/request. **No Investments figure published anywhere public.**
- TradesViz, Mozaic, Open Banking Tracker — Plaid institution coverage incl. Acorns, Stash, Public, M1
- CryptoBriefing / Binance.US blog, Feb 2025 — USD deposit and withdrawal restoration (2025-02-19)
- Spark.money — Bitcoin explorer API comparison (Esplora ~50 req/s; managed 500k req/mo free; mempool.space undisclosed limits)
- CoinStats, 2026 — Bitcoin xPub API comparison (Blockchair xpub/ypub/zpub; mempool.space address-level API plus `/wallet`); mempool PRs #6885/#6889 — watch-only wallet
- Delta by eToro, App Store / Google Play — v2026.4.0, ~2026-12-10, active

**First-hand measurement (HIGH, perishable)**
- CORS probes against 24 endpoints, `curl` with `Origin: https://app.widgethub.test`, US residential IP, **2026-12-14**. Full table under [Measured transport facts](#measured-transport-facts-2026-12-14). **Re-measure before each release — none of this is contractual.**
