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
| [0011](#adr-0011) | Tritanopia exemption for categorical slots 4–5 | Accepted | Phase-01 plan-04 checkpoint |
| [0012](#adr-0012) | Official @sqlite.org/sqlite-wasm + opfs-sahpool VFS for the web store, deviating from PRD §14.1's wa-sqlite | Accepted | Phase-02 research + D-12 |
| [0013](#adr-0013) | Emberline foundations and shared design tokens for an independently packaged Orbit demo | Accepted | Product owner, 2026-12-16 |
| [0014](#adr-0014) | Orbit and Glance ambient-motion exemption to DESIGN.md's no-unprompted-spinning rule | Accepted | Phase 5 D-02, 2026-12-20 |
| [0015](#adr-0015) | DayFlow Messenger on a private Matrix homeserver; no bridges to outside networks (narrow pilot exception in ADR-0016) | Proposed | PRD Amendment A2 / A3, 2026-12-25 |
| [0016](#adr-0016) | Narrow isolated Glance command channel exception for a platform-authorized Meta glasses (Mai) pilot | Accepted (pilot-scoped) | PRD Amendment A3, 2026-12-25 |

---

### ADR-0001 — Pure-TypeScript shared core

**Context.** The salience engine must run identically on web, desktop, and mobile, inside a worker, and in Node for CI replay.

**Decision.** `packages/core` is strict TypeScript with **zero runtime dependencies** — no DOM, no network, no I/O.

**Rejected.** A Rust core compiled to WASM. Faster in isolation, but the WASM boundary costs more in serialization than a 60-widget scoring pass costs to compute, and it would make the open-source widget SDK substantially harder to contribute to.

**Consequence.** `core` must never acquire a runtime dependency — doing so breaks mobile and the worker sandbox simultaneously. Enforced by `dependency-cruiser` in CI.

### ADR-0002 — Tauri over Electron

**Context.** DayFlow's core promise is *always open and ambient* — a tray popover, an always-on-top mini-board, a second-monitor fullscreen.

**Decision.** Tauri 2 (Rust shell + system webview).

**Rejected.** Electron. 120+ MB binary, 300+ MB RSS. **For an always-open app that footprint is a product defect, not an implementation detail.** Also rejected: fully native per OS (≈3× cost).

**Consequence.** We inherit system-webview variance across platforms and must test on each. Accepted in exchange for an 8–20 MB binary and 60–90 MB RSS.

### ADR-0003 — Declarative widget renderer

**Context.** Widgets must render on web, desktop, **and inside iOS/Android widget extensions** where no JS runtime exists.

**Decision.** `render` returns a **form tree** composed from the nine forms. A widget cannot emit arbitrary DOM.

**Consequence — four benefits from one decision.** The fixed visual grammar is structurally enforced rather than review-enforced; accessibility is inherited rather than re-implemented per widget; native SwiftUI/Glance rendering becomes possible from the same definition; and the sandbox's attack surface is a serializable tree rather than a DOM. The cost is real expressive limitation, paid deliberately.

### ADR-0004 — No network in the widget sandbox

**Context.** DayFlow holds calendar, financial, health, and message-metadata signals simultaneously — among the most sensitive datasets a consumer app can assemble.

**Decision.** Third-party widget code runs with **no network access whatsoever**. Data arrives only as Signals the host fetched under a user-granted scope.

**Consequence.** **A widget cannot phone home, therefore a widget cannot exfiltrate.** A conventional "plugins can fetch" model would make one malicious widget a catastrophic breach. Widgets needing external data must be paired with a certified connector.

### ADR-0005 — Relay in TypeScript

**Context.** The house default is Laravel 11 / PHP 8.4.

**Decision.** The relay is TypeScript + Fastify on Node 24 LTS.

**Rationale.** The relay shares the Signal envelope, the connector normalizers, and the Zod schemas with the clients. **Duplicating those in PHP is the actual risk** — two implementations of a normalizer drift, and the drift shows up as wrong numbers on a user's board. The relay is also thin (credential custody, webhooks, rate shaping) and does not justify a second runtime.

**Consequence.** A documented deviation from house standards. Postgres 17 + Redis 7 remain per standard.

<a id="adr-0006"></a>

### ADR-0006 — Custom form renderer

**Context.** The visual grammar is nine fixed forms with strict mark specs, and three of them (bullet, baseline band, horizon strip) are not well served by general libraries anyway.

**Decision.** Build `@dayflow/forms`.

**Rejected.** Recharts, Vega, ECharts — roughly 10× the bundle for capability we have **explicitly banned**, and incompatible with ADR-0003's native renderer.

**Consequence.** This is the correct build-not-buy call precisely because our requirement is *narrower* than the libraries' scope, not broader.

### ADR-0007 — Yjs CRDT + E2EE sync

**Decision.** Layout, configuration, and preferences sync as Yjs documents, encrypted client-side with XChaCha20-Poly1305 under a key derived from the user's passphrase. The server stores opaque blobs.

**Rejected.** Last-write-wins (loses a pin made on a phone while the desktop was open). Operational transform (the server must understand plaintext — incompatible with E2EE).

**Consequence.** **Losing the passphrase without a recovery code means the synced data is unrecoverable.** We say so plainly and require the recovery code to be saved before sync activates. An E2EE product with a reset link is not an E2EE product.

<a id="adr-0008"></a>

### ADR-0008 — The relay is never a signal history

**Decision.** The relay's signal ring buffer exists only to bridge a webhook arriving and the device next connecting. Entries are **deleted on delivery and hard-expire at 72 hours** regardless.

**Consequence.** No product feature may be built that depends on the relay retaining signals longer. This constraint is what keeps the privacy claim true **over time** rather than true only today — it is the kind of commitment that erodes feature by feature unless written down as a boundary.

<a id="adr-0009"></a>
### ADR-0009 — No pie, donut, or dual-axis charts

**Decision.** These forms are absent from the form union. They are not implementable, not merely discouraged.

**Rationale.** Dual-axis charts invent correlations — the alignment of two scales is arbitrary, so the chart asserts a relationship not present in the data. Pies and donuts fail at comparing close values and at more than ~6 segments. A single ratio is a meter or a bullet; part-to-whole is a horizontal stacked bar.

**Consequence.** Some requests will be refused. The refusal is the point.

<a id="adr-0010"></a>

### ADR-0010 — The self-host build is functionally complete

**Decision.** The Apache-2.0 relay image supports every connector, webhook, and sync capability. The commercial tier sells operation, not capability.

**Rationale.** Crippling the self-host build to protect the paid tier breaks the open-core bargain and the self-hosted-deployment goal. Self-hosters were never the paying cohort — **they are the supply side**, writing connectors and widgets. The paid tier's honest pitch is "we run it, back it up, and keep the keys rotated."

**Consequence.** Feature gating lives in the hosted service's billing layer, never in the open-source code.

<a id="adr-0011"></a>
### ADR-0011 — Tritanopia exemption for categorical slots 4–5

**Context.** The original Lumen rule 4 requires adjacent-pair CVD separation of ΔE ≥ 8 (OKLab ×100), and claims the normative slot ordering "was enumerated and only those clearing every adjacent-pair gate in both modes were kept." Measured with `culori@4.0.2` at full dichromat severity, that claim holds for protanopia (adjacent-pair min 8.9) and deuteranopia (min 10.2) in all four themes, but **not** for tritanopia: slot 4 yellow (`#eda100` light / `#c98500` dark) next to slot 5 magenta (`#e87ba4` / `#d55181`) separates at ΔE 7.5 (light) / 6.06 (dark). This is the only failure in the entire palette; every other adjacent pair, under every simulation, clears 8.

**Decision.** Accept a single named, dated, recorded exemption for exactly `cvd-adjacent-separation / themeId=* / subject=cat-4|cat-5|trit` in [`packages/tokens/palette-exemptions.json`](../../packages/tokens/palette-exemptions.json). The gate stays global and strict: protanopia and deuteranopia are enforced on all pairs, tritanopia is enforced on all pairs except this one, and the exemption re-fails the build if either measured value regresses past its grant-time value by more than 0.01.

**Rejected.** *Revise slots 4/5* — changing a normative table (and PRD §8.4) to make all three CVDs clear 8; cheap now but unnecessary given the mitigations below, and it would reopen the enumerated ordering. *Narrow the rule* — making `cvd-adjacent-separation` cover protanopia/deuteranopia only and demoting tritanopia to reported-and-ratcheted; strictly worse because it silently weakens the gate for every future theme rather than waiving one named pair.

**Rationale.** Tritanopia and tritanomaly affect ≈ 1 in 10 000 people and are not sex-linked, versus ≈ 1 in 12 men for red-green deficiency. Normative rule 5 already supplies directional texture fill (45°/135°) as the backup identity channel, and the mark spec mandates direct labels from the 4th series onward — both cover slots 4 and 5 specifically, so identity for the affected pair never rides on hue alone. Rule 3 already concedes the full eight cannot clear all-pairs CVD separation.

**Consequence.** [DESIGN.md §2](../../DESIGN.md#2-color-palette--roles) carries the amendment to state the gate's true scope (red-green-complete; tritanopia-exempt at slots 4–5) and to link the exemption. Reversing this exemption — restoring a strict tritanopia gate on slots 4–5 — requires revising the slot values, which is a change to a normative table and therefore a new ADR.

<a id="adr-0012"></a>

### ADR-0012 — Official sqlite-wasm + opfs-sahpool for the web store

**Context.** PRD §14.1 names `wa-sqlite` as the browser SQLite for the web store. Phase-2 research (2026-12-15, HIGH confidence, tool-verified) found two facts that change the calculus. First, the SQLite team now publishes an official WASM build — `@sqlite.org/sqlite-wasm`, current at `3.55.0-build1` (2026-12-09), Apache-2.0 — whereas `wa-sqlite@1.0.0` is a single-maintainer project whose npm `latest` predates the official build's cadence. Second, the official build's `opfs-sahpool` VFS is the one persistence VFS that needs **no COOP/COEP response headers and no SharedArrayBuffer** (verified against sqlite.org/wasm/doc/persistence.md); the standard `opfs` VFS and wa-sqlite's SAB-based variants silently require cross-origin isolation, which breaks embedding and is easy to miss until deploy. `opfs-sahpool` also exposes exactly the two synchronous methods SIG-04 needs: `exportFile(name) → Uint8Array` (pre-migration backup) and `importDb(name, bytes)` (clean rollback).

**Decision.** The web store uses the official `@sqlite.org/sqlite-wasm` with the `opfs-sahpool` VFS, running in a dedicated DB worker (the VFS requires a Worker; main-thread sync access handles are unavailable). This is a deliberate, recorded deviation from PRD §14.1's named `wa-sqlite`.

**Rejected.** *`wa-sqlite` + `OPFSCoopSyncVFS`* — it supports limited multi-tab concurrency and good large-DB performance (the PowerSync 2026 survey recommends it), but multi-tab concurrency is a non-requirement here: DayFlow already mandates a single engine worker that owns derivation (ENG-09, Appendix C.2), so one writer is the design, not a limitation. Its SAB-based VFS reopens the COOP/COEP header question the official `opfs-sahpool` closes, and the project is single-maintainer. *Node-side `better-sqlite3` for store tests* — it has a native `install` script that the empty `onlyBuiltDependencies` supply-chain allowlist (Phase-1 T-3) blocks; store SQL round-trip tests use Node 22's built-in `node:sqlite` instead, adding zero build-script surface.

**Consequence.** The `opfs-sahpool` single-connection constraint is acceptable — indeed a feature — given the single-engine-worker design. No cross-origin-isolation headers to deploy, a simpler PWA, and purpose-built synchronous backup/restore for the migration path. The CORS measurements that informed the default-feed set (02-RESEARCH) are perishable and must be re-verified before each release. Reversing this decision — returning to `wa-sqlite` or the SAB-based `opfs` VFS — reopens the header question and therefore requires a new ADR.

<a id="adr-0013"></a>
### ADR-0013 — Emberline foundations and a standalone Orbit demo

**Accepted 2026-12-16** by the product owner. The [canonical design guide](../../DESIGN.md) implements this decision. The supplied source and migration plan are preserved in Git revision `8945157`.

**Context.** The original alpha ruling (revision `8945157`) protected standalone distribution by keeping two palettes and token graphs separate. Build-time generation lets the product and demo share design decisions while retaining independent delivery.

**Decision.** The following four choices govern migration.

1. **Scope.** Product and alpha share one typed design source at build time. Generate a self-contained CSS and JavaScript subset for the vanilla alpha. Keep both offline HTML exports and the prohibition on runtime imports of product packages.
2. **Identity.** Emberline supplies Ember Orange, warm surfaces, control shapes and type roles. Use Source Sans 3 throughout. Preserve the colorful, rotatable 3D orbit and Lumen’s quantitative grammar. Keep the UI action color independent of the chart accent. Existing palette gates and [ADR-0009](#adr-0009) and [ADR-0011](#adr-0011) remain in force.
3. **Appearance.** On first visit the demo pairs a dark orbit with a light reader. Offer explicit light and dark modes and remember the choice. The product shell follows the device preference when no valid override exists.
4. **Editing.** Maintain token values in `packages/tokens`. Generate the token reference in [root DESIGN.md](../../DESIGN.md) and the runtime assets from that registry. Authors edit the guide’s design rules directly. The guide is the single design reference.

**Scope amendment.** Effective immediately, this decision supersedes the prohibition on shared palettes and build-time token generation. Alpha consumes generated local assets. Validate alpha CSS, JavaScript canvas colors and markup alongside the product. Preserve the product validator, publisher safeguards and standalone runtime boundary.

<a id="adr-0014"></a>
### ADR-0014 — Orbit and Glance ambient-motion exemption

**Accepted 2026-12-20** (Phase 5, decision D-02). Amends the motion rules in the [canonical design guide](../../DESIGN.md); [ADR-0013](#adr-0013) is otherwise unchanged.

**Context.** [DESIGN.md §6](../../DESIGN.md#6-depth--elevation) asks to "keep the sphere calm while unattended" and [§7](../../DESIGN.md#7-dos-and-donts) says "Avoid unprompted continuous spinning, bouncing controls and animated counters." The shipped 5.1 React workspace nevertheless loops: the Orbit globe yaws on its own and the satellite rings drift whenever reduced motion is off. That slow drift is part of the Orbit's identity (D-01/D-02) and signals that the board is live, so the choice is between deleting it and bounding it. An unbounded exception would let any future surface loop and cite the Orbit as precedent; this record names exactly what may loop and when it must stop.

**Decision.** The rule stays in force everywhere. The following looping surfaces, and only these, are exempt, at the rates listed:

1. **Orbit globe auto-yaw** — `OrbitStageIsland` (`apps/web/src/workspace/orbit/OrbitStageIsland.tsx`) advances `drag.yaw += drag.vyaw * dt + 0.055 * dt`, i.e. 0.055 rad/s (≈ one revolution per 114 s), plus the decaying coast after a drag.
2. **Satellite ring drift** — the same RAF loop moves the satellite pills around two concentric ellipses at 0.045 rad/s (outer ring) and 0.065 rad/s (inner ring); drift stops while the satellites are arranged (`Satellites · N` pill pressed).
3. **`LoginSwirl` backdrop** — the three-layer SVG swirl behind the auth screen (`apps/web/src/workspace/auth/LoginSwirl.tsx`, `auth.css` keyframes `df-ws-swirl-base` 44 s, `df-ws-swirl-silk-a` 34 s, `df-ws-swirl-silk-b` 42 s, `infinite alternate`). Shown only on `/login` and `/request-account`, never over the board.
4. **Ticker marquee** — the live ticker (`apps/web/src/workspace/shell/Ticker.tsx`, `shell-workspace.css` `df-ws-ticker-scroll`, `linear infinite`). It is **opt-in**: off by default, switched on by the user in Tune. It is therefore user-prompted, not ambient, and is recorded here for completeness so the animation audit can allow-list it.
5. **Glance companion** (added 2026-12-23) — the launcher in the corner of the Orbit panel and its panel (`apps/web/src/workspace/glance/glance-workspace.css`). Two groups, fixed by what they mean:
   - *Idle*, showing that Glance is there: `df-glance-float` 3.8 s, `df-glance-orbit` 9 s, `df-glance-tilt` 5.6 s, `df-glance-breathe` 2.8 s; `df-glance-sleepy` 6.5 s in quiet hours; `df-glance-pulse-ring` 1 s while Glance has something urgent.
   - *Active*, showing what the user asked Glance to do: listening or live (`df-glance-pulse-ring` and `df-glance-listen-lean` 1.15 s, `df-glance-orbit` 2.4 s, `df-glance-breathe` 1.3 s), thinking (`df-glance-think` 1.6 s, `df-glance-orbit` 1.4 s, `df-glance-tilt` 1.8 s, `df-glance-dot-bounce` 1.1 s) and speaking (`df-glance-speak` 0.85 s, `df-glance-talk-bob` 0.48 s). These run only while that activity lasts.

**Freeze triggers (each mandatory).** Every exempt surface must hold still (no transform change between frames, CSS animations paused or removed) while any of the following holds:

- `prefers-reduced-motion: reduce`;
- the Sensory Governor is `still`, or the user has chosen "Keep my layout still" (today: Tune → *Still motion*);
- the pointer or keyboard focus is within the Orbit stage (the ticker: hover or focus within the ticker; Glance's idle loops: also hover or focus within Glance, or its panel being open; Glance's active loops are exempt from this trigger alone, because the user is then necessarily pointing at Glance or typing into it);
- any spread, Why popover, Why overlay, command palette or dialog is open;
- the Privacy Curtain is active;
- the document is hidden (`document.hidden`).

As of acceptance the shipped code honours reduced motion and *Still motion* on every surface, hover/focus on the ticker, and `document.hidden` on `LoginSwirl`. The remaining triggers are requirements on Phase 5 work, not descriptions of shipped behaviour; they are verified by the audit below.

**Amended 2026-12-23.** Glance (item 5) was added at the product owner's decision when the companion shipped with idle motion. It is a character whose movement is how it reads as present, but it is held to every trigger above: `useGlanceMotion` (`apps/web/src/workspace/glance/glanceMotion.ts`) reads the same freeze store as the Orbit.

**Rejected.** *Remove ambient drift entirely* — satisfies the letter of §7 but loses the Orbit identity D-01/D-02 protect, and makes a live board indistinguishable from a frozen one. *A blanket "decorative motion is fine" carve-out* — unenforceable, and it invites every new surface to loop.

**Consequence.** A Playwright motion audit (plan 05-15) samples Orbit node and satellite transforms 500 ms apart under `prefers-reduced-motion: reduce` and asserts they are equal, and asserts that `document.getAnimations()` contains no infinite animation outside this allow-list. Adding any other looping surface, or raising a listed rate, requires amending this ADR; removing a freeze trigger requires a new ADR. Code that implements a freeze trigger cites ADR-0014 in a comment so the allow-list stays discoverable from the source.

<a id="adr-0015"></a>
### ADR-0015 — DayFlow Messenger on a private Matrix homeserver

**Proposed 2026-12-24** at the product owner's direction. Development is authorized behind a flag. Acceptance is required before anyone outside the team can use it. Implements [PRD §15.5](../DayFlow-PRD.md) (Amendment A2).

**Context.** DayFlow users should be able to chat, call, hold video conferences and exchange files with each other. The original request also asked for one inbox across iMessage, WhatsApp, Facebook Messenger and Instagram. Four facts shape the answer:

- None of those four offers an API for a personal inbox. Community bridges act as the user's linked device (WhatsApp) or reuse their session cookies (Messenger, Instagram); iMessage needs a Mac per user. Their published roadmaps list no call support.
- PRD §18.1 and [`CONTRIBUTING.md`](../CONTRIBUTING.md) §1.4 already make "automating someone's logged-in session to work around a missing API" non-mergeable. That describes these bridges.
- DayFlow already has accounts, approved devices and a relay that must never hold content ([ADR-0008](#adr-0008)).
- A messenger lets strangers reach people as young as 13, so contact rules must hold even against a modified client.

**Decision.**

1. **Matrix, run by us, closed.** Synapse runs as a separate, version-pinned service with its own database. Its image is unmodified. Federation, open registration, password login, the user directory, public rooms and server-side link previews are off.
2. **The relay brokers every sign-in.** An approved DayFlow device asks the relay for a messenger session. The relay signs a 60-second Ed25519 token with a key used for nothing else, exchanges it with Synapse over the internal network (`org.matrix.login.jwt`), and returns only the resulting short-lived Matrix session. The reverse proxy blocks the public login and registration endpoints. The exchange stays on the server because Synapse accepts such a token repeatedly until expiry, plus two minutes of clock leeway.
3. **Opaque identifiers.** Matrix user and device IDs are random and mapped in the relay. DayFlow ULIDs are not reused, because they encode creation time and other people can see Matrix IDs.
4. **The relay decides who may contact whom; Synapse enforces it.** A small Synapse module asks the relay before each room creation, invitation, join, message and message deletion, and before messages between devices, and **fails closed**. It also refuses unencrypted events, hides keys and devices from people who share no room, and tells the relay which rooms two people share, so that the relay can take someone out of them after a block. Synapse has no official hook for some of this, so the module replaces four internal methods while Synapse runs. Synapse refuses to start if those methods have changed. Contacts are made by exchanging a private invite, never by search.
5. **End-to-end encryption always.** The web client uses `matrix-js-sdk` with its Rust crypto module, in a lazily loaded chunk. Keys are backed up under a recovery key that only the person holds. The relay never receives keys, and it receives message content in one case only: when a person reports someone, the messages they select are sent to the relay as text and stored encrypted there.
6. **Calls use MatrixRTC with a LiveKit SFU**, not a DayFlow signalling protocol. DayFlow builds the call interface on `matrix-js-sdk` and `livekit-client`. A time-boxed spike opens the calls phase; if media encryption or key rotation cannot be made reliable, we serve unmodified Element Call from its own origin in an iframe instead.

   *Changed 2026-12-25 while building Phase 6.* The LiveKit SFU stays; MatrixRTC and `lk-jwt-service` are not used. `lk-jwt-service` verifies only who the caller is, through Matrix federation (off here), not whether they are in the room. Call membership state events need a power level that only a room's creator has, and the policy module forbids changing power levels; Element Call depends on the same events, so the iframe fallback would not work either. Instead the relay asks Synapse who is in the room, applies the writing rules and signs the LiveKit token itself. It removes anyone who no longer qualifies. LiveKit's participant list is the call membership, ringing is an encrypted room event, and media keys travel as encrypted device messages. See [CALLS.md](../../deploy/synapse/CALLS.md).
7. **The board sees state, not messages.** Signals are derived on the device and carry counts and ages only.
8. **Outside networks are handoff only.** DayFlow opens the other app or shares a call link through it. No bridge code, configuration or instructions ship in this repository. *(Amended 2026-12-25 by [ADR-0016](#adr-0016): permits an isolated, platform-authorized, opt-in Glance command channel pilot for one paired wearer and one dedicated conversation, keeping DayFlow Messenger, general inboxes, session cookies, and Matrix bridges out of scope.)*
9. **License boundary.** Synapse, the LiveKit authorization service and Element Call are AGPL-3.0; LiveKit, `livekit-client` and `matrix-js-sdk` are Apache-2.0. AGPL components stay separate services with source links. Our Synapse module imports Synapse code, so it is AGPL-3.0 in its own directory. CI refuses AGPL packages in the web bundle.

**Rejected.**

- *A unified inbox through mautrix bridges.* Conflicts with §18.1, puts users' accounts at risk of suspension, and a hosted bridge must decrypt messages and hold live sessions. That would end the claim that we cannot read messages. Offering it needs a new ADR **and** an amendment to §18.1.
- *Meta's EU interoperability program.* Official, but limited to European WhatsApp and Messenger users, and gated by an application, NDA and agreement. It adds reach without importing a person's inbox. Revisit after launch (PRD Q-14).
- *Building our own protocol on the relay.* Encrypted groups, multi-device keys, history and calls are years of specialist work, and it would make the relay a message store.
- *Matrix Authentication Service with the relay as an OIDC provider.* This is where Matrix sign-in is heading and it would admit third-party clients. It also adds another service and makes the relay an identity provider, for clients we do not support yet. The session endpoint hides the choice from clients, so moving later is contained.
- *Peer-to-peer calls.* They reveal each person's IP address to the other.
- *Embedding Element Call in the PWA bundle.* License risk, and it would ignore `DESIGN.md`.

**Consequences.**

- DayFlow becomes the operator of a communications service. Counsel review, a staffed report queue, a restore drill and an external security review are launch gates (DF-174), and some have long lead times.
- We can see metadata: who is in contact, when, how much, and from which IP address. The privacy page must say so.
- Losing every device and the recovery key loses message history, as in [ADR-0007](#adr-0007).
- Closed sign-in means Element and other Matrix apps cannot connect.
- The homeserver name is permanent: it is part of every user ID. It must be decided before the first real account.
- Production needs two new hostnames and open media ports, and LiveKit capacity limits conference size.
- `org.matrix.login.jwt` is a non-standard Synapse feature, and the MatrixRTC endpoints are still settling. The module also depends on Synapse internals that can change without notice. Versions are pinned, and the live tests must pass before every upgrade.
- [ADR-0008](#adr-0008) is unchanged. The homeserver stores ciphertext; the relay stores contacts, policy and the reports described in point 5, but no other message content.

**Verified 2026-12-24.** Synapse v1.167.1 accepts EdDSA-signed tokens (tested in the published image). Signing in as the same device and calling `/logout` removes that device and both its tokens, so the relay needs no homeserver admin credential; server admins would bypass the policy module, so none is created. `user_may_invite` and `user_may_create_room` exist in its module API. Licenses and versions were read from each project's repository: Synapse v1.167.1, LiveKit v1.14.1, lk-jwt-service v0.11.0, Element Call v0.30.2, `matrix-js-sdk` 45.4.0, `livekit-client` 2.26.3.

<a id="adr-0016"></a>
### ADR-0016 — Narrow Glance command channel exception for Meta glasses (Mai) pilot

**Accepted 2026-12-25 (pilot-scoped)** at the product owner's direction. Amends [ADR-0015](#adr-0015) decision 8 and implements [PRD Amendment A3](../DayFlow-PRD.md) (§15.5, DF-172) for the pilot described in [DayFlow-Meta-Glasses-Plan.md](../DayFlow-Meta-Glasses-Plan.md) §2A–2B.

**Context.** Meta glasses users can address a named chat by voice while walking with a locked phone, whereas browser-based paired audio is constrained by OS background suspension and browser audio routing. Evaluating whether a dedicated named-chat command channel materially reduces phone touches requires a bounded pilot comparison without weakening DayFlow's ban on messaging bridges, inbox scraping, or session-cookie harvesting.

**Decision.**

1. **Narrow pilot exception to DF-172.** Outside messaging networks remain handoff only except for a documented, platform-authorized Glance pilot. The pilot may process new commands deliberately addressed to the paired assistant in one dedicated conversation for one paired wearer and return bounded replies to that same conversation.
2. **Strict exclusions.** General inboxes, unrelated threads, contact discovery, group monitoring, historical import, DayFlow Messenger private conversations, and Matrix bridging remain permanently out of scope.
3. **Zero credentials or scrapers in this repository.** No external messaging credentials, session cookies, cookie-harvesting code, general-purpose bridges, or broad-permission browser extensions (`<all_urls>`) may enter the DayFlow repository. Any experimental browser extension lives in a separate repository and still requires documented prior platform authorization before live use; moving code elsewhere does not itself authorize use.
4. **In-repo synthetic seam only.** The DayFlow repository may contain only the authenticated pairing capability manager, origin-checked message contract, and synthetic/fixture test adapter (disabled by default, individually revocable per account, and restricted to generic status, next-event countdown, and phone-confirmed task drafts).
5. **Mechanical CI enforcement.** `scripts/check-no-bridges.mjs` (`pnpm security:bridges`) enforces DF-172 and this ADR in CI.

**Pilot governance record.**

- **Pilot owner:** S. Udoshi (Product Owner)
- **Pilot window:** 2026-12-25 through 2027-03-25 (re-evaluate or retire at end date)
- **Permitted participants:** 5–10 consenting internal DayFlow pilot users (explicit opt-in; disabled by default)
- **Live-access gate:** Live external platform processing stays blocked unless documented prior authorization from the messaging platform is recorded for the exact read/reply mechanism
- **Stop conditions:** Halt immediately on any wrong-thread reply, unintended write, duplicate draft, privacy disclosure, unverified sender identity, or unauthorized session-cookie collection

**Consequences.** DayFlow Messenger and PRD §18.1's prohibition on credential/session-cookie scraping remain intact. If platform authorization is not granted or the comparison does not materially outperform paired phone audio on privacy and reliability, the pilot seam is removed at pilot close.
