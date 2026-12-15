# Architecture decision records

Decisions that are expensive to reverse. **Reversing one requires a new ADR, not a quiet commit.**

As implementation begins, each record below moves to its own `NNNN-slug.md` file with full context and consequences. They are consolidated here while the project is pre-implementation.

| ADR | Decision | Status | Source |
|---|---|---|---|
| [0001](#adr-0001) | Pure-TypeScript shared core; no WASM/Rust core | Accepted | PRD §13.1 |
| [0002](#adr-0002) | Tauri over Electron for desktop | Accepted | PRD §13.1 |
| [0003](#adr-0003) | Declarative widget renderer; no arbitrary DOM | Accepted | PRD §10.5 |
| [0004](#adr-0004) | Widget sandbox has no network access | Accepted | PRD §10.6 |
| [0005](#adr-0005) | Relay in TypeScript, deviating from the Laravel/PHP house default | Accepted | PRD §13.1 |
| [0006](#adr-0006) | Custom form renderer over a charting library | Accepted | PRD §13.1 |
| [0007](#adr-0007) | Yjs CRDT + E2EE sync; the server is zero-knowledge | Accepted | PRD §14.3 |
| [0008](#adr-0008) | The relay never becomes a queryable signal history | Accepted | PRD §13.3 |
| [0009](#adr-0009) | No pie/donut charts and no dual-axis charts, ever | Accepted | PRD §8.3 |
| [0010](#adr-0010) | The self-host build is functionally complete | Accepted | PRD §13.5 |

---

### ADR-0001 — Pure-TypeScript shared core

**Context.** The salience engine must run identically on web, desktop, and mobile, inside a worker, and in Node for CI replay.

**Decision.** `packages/core` is strict TypeScript with **zero runtime dependencies** — no DOM, no network, no I/O.

**Rejected.** A Rust core compiled to WASM. Faster in isolation, but the WASM boundary costs more in serialization than a 60-widget scoring pass costs to compute, and it would make the open-source widget SDK substantially harder to contribute to.

**Consequence.** `core` must never acquire a runtime dependency — doing so breaks mobile and the worker sandbox simultaneously. Enforced by `dependency-cruiser` in CI.

### ADR-0002 — Tauri over Electron

**Context.** WidgetHub's core promise is *always open and ambient* — a tray popover, an always-on-top mini-board, a second-monitor fullscreen.

**Decision.** Tauri 2 (Rust shell + system webview).

**Rejected.** Electron. 120+ MB binary, 300+ MB RSS. **For an always-open app that footprint is a product defect, not an implementation detail.** Also rejected: fully native per OS (≈3× cost).

**Consequence.** We inherit system-webview variance across platforms and must test on each. Accepted in exchange for an 8–20 MB binary and 60–90 MB RSS.

### ADR-0003 — Declarative widget renderer

**Context.** Widgets must render on web, desktop, **and inside iOS/Android widget extensions** where no JS runtime exists.

**Decision.** `render` returns a **form tree** composed from the nine forms. A widget cannot emit arbitrary DOM.

**Consequence — four benefits from one decision.** The fixed visual grammar is structurally enforced rather than review-enforced; accessibility is inherited rather than re-implemented per widget; native SwiftUI/Glance rendering becomes possible from the same definition; and the sandbox's attack surface is a serializable tree rather than a DOM. The cost is real expressive limitation, paid deliberately.

### ADR-0004 — No network in the widget sandbox

**Context.** WidgetHub holds calendar, financial, health, and message-metadata signals simultaneously — among the most sensitive datasets a consumer app can assemble.

**Decision.** Third-party widget code runs with **no network access whatsoever**. Data arrives only as Signals the host fetched under a user-granted scope.

**Consequence.** **A widget cannot phone home, therefore a widget cannot exfiltrate.** A conventional "plugins can fetch" model would make one malicious widget a catastrophic breach. Widgets needing external data must be paired with a certified connector.

### ADR-0005 — Relay in TypeScript

**Context.** The house default is Laravel 11 / PHP 8.4.

**Decision.** The relay is TypeScript + Fastify on Node 24 LTS.

**Rationale.** The relay shares the Signal envelope, the connector normalizers, and the Zod schemas with the clients. **Duplicating those in PHP is the actual risk** — two implementations of a normalizer drift, and the drift shows up as wrong numbers on a user's board. The relay is also thin (credential custody, webhooks, rate shaping) and does not justify a second runtime.

**Consequence.** A documented deviation from house standards. Postgres 17 + Redis 7 remain per standard.

### ADR-0006 — Custom form renderer

**Context.** The visual grammar is nine fixed forms with strict mark specs, and three of them (bullet, baseline band, horizon strip) are not well served by general libraries anyway.

**Decision.** Build `@widgethub/forms`.

**Rejected.** Recharts, Vega, ECharts — roughly 10× the bundle for capability we have **explicitly banned**, and incompatible with ADR-0003's native renderer.

**Consequence.** This is the correct build-not-buy call precisely because our requirement is *narrower* than the libraries' scope, not broader.

### ADR-0007 — Yjs CRDT + E2EE sync

**Decision.** Layout, configuration, and preferences sync as Yjs documents, encrypted client-side with XChaCha20-Poly1305 under a key derived from the user's passphrase. The server stores opaque blobs.

**Rejected.** Last-write-wins (loses a pin made on a phone while the desktop was open). Operational transform (the server must understand plaintext — incompatible with E2EE).

**Consequence.** **Losing the passphrase without a recovery code means the synced data is unrecoverable.** We say so plainly and require the recovery code to be saved before sync activates. An E2EE product with a reset link is not an E2EE product.

### ADR-0008 — The relay is never a signal history

**Decision.** The relay's signal ring buffer exists only to bridge a webhook arriving and the device next connecting. Entries are **deleted on delivery and hard-expire at 72 hours** regardless.

**Consequence.** No product feature may be built that depends on the relay retaining signals longer. This constraint is what keeps the privacy claim true **over time** rather than true only today — it is the kind of commitment that erodes feature by feature unless written down as a boundary.

### ADR-0009 — No pie, donut, or dual-axis charts

**Decision.** These forms are absent from the form union. They are not implementable, not merely discouraged.

**Rationale.** Dual-axis charts invent correlations — the alignment of two scales is arbitrary, so the chart asserts a relationship not present in the data. Pies and donuts fail at comparing close values and at more than ~6 segments. A single ratio is a meter or a bullet; part-to-whole is a horizontal stacked bar.

**Consequence.** Some requests will be refused. The refusal is the point.

### ADR-0010 — The self-host build is functionally complete

**Decision.** The Apache-2.0 relay image supports every connector, webhook, and sync capability. The commercial tier sells operation, not capability.

**Rationale.** Crippling the self-host build to protect the paid tier breaks the open-core bargain and the self-hosted-deployment goal. Self-hosters were never the paying cohort — **they are the supply side**, writing connectors and widgets. The paid tier's honest pitch is "we run it, back it up, and keep the keys rotated."

**Consequence.** Feature gating lives in the hosted service's billing layer, never in the open-source code.
