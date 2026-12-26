# Privacy

Written in plain language, because a privacy policy nobody can read is not consent. The formal policy is at `/legal/privacy`; this document explains the mechanisms that make it true.

---

## The one-sentence version

**Your numbers stay on your device. Your tasks and pages sync only if you choose, encrypted so we cannot read them.**

That is an architectural fact, not a promise of restraint. The sections below name the mechanism behind each claim.

---

## What stays on your device

Everything the product is actually about:

- Every **signal** — transactions, step counts, heart rate, calendar events, emails, sensor readings
- Every **baseline** the engine learns about you
- Every **derived metric** and every computed score

The relay has no signal store. Its delivery buffer exists only to bridge the gap between a webhook arriving and your device next connecting; entries are **deleted on delivery and hard-expire at 72 hours** regardless. No product feature may be built that depends on it persisting longer (ADR-0008) — that constraint is what keeps this claim true over time, rather than true only today.

## What syncs, and why you can trust it

**Tasks, notebook pages and their files** sync only if you turn on encrypted sync. They are **end-to-end encrypted**:

- A random secret made on your device encrypts everything with XChaCha20-Poly1305 before it leaves
- Your passphrase (through Argon2id) and your recovery code each lock that secret; neither is ever transmitted
- A new device needs your approval, and then the passphrase or the recovery code

**We cannot read your tasks, pages, files or their names.** The server stores opaque blobs. It *can* see how many there are, their sizes, and when they change — we state that plainly rather than glossing it. As with any web app, you also trust the server to send you the genuine DayFlow code.

**One exception: Glance.** Tasks you add through Glance also stay in Glance's own memory, which its assistant uses. The server stores that memory in a form it can read, whether or not encrypted sync is on. Tasks added in the Hub are never part of it.

**Recovery is honest.** Lose your passphrase without a saved recovery code and the synced data is unrecoverable. We say so at setup, require the recovery code to be saved before sync activates, and do not offer a backdoor. An E2EE product with a password-reset link is not an E2EE product.

**Board settings** (layout mode, tuning code, city, topics and alert limits) also sync when you sign in, so a change on your phone shows up on your laptop. These are **not yet end-to-end encrypted**: the server stores them in a form it can read. Moving them into encrypted sync is planned.

**On your device,** DayFlow's content is not encrypted, and it stays after you sign out. Anyone who can use your browser profile can read it.

## Messages (DayFlow Messenger)

Off unless the operator switches it on. Messages and files are **end-to-end encrypted**: the server stores ciphertext and cannot read it.

**What the server does see:** your name for messages, your age band (not your birth date), your contacts and blocks, who is in which chat, when messages and files were sent and how large files are, and your devices and IP addresses.

**The one time content reaches us** is a report: the messages you choose to attach are sent to DayFlow, stored encrypted, and read by admins. Each opening is recorded.

**How long:** messages 365 days; files 90 days after they were last downloaded (180 at most); closed reports 180 days, longer under a legal hold. An operator of their own instance can change the first two and lengthen the third. Backups keep deleted data until they are removed.

**Export:** the account export holds your messaging profile, contacts, blocks, invitations and the reports you sent. Messages and files can only be saved on a device with your keys: message settings → *Save my messages and files*.

**Deletion:** when your account is purged after the 30 days, the homeserver account is erased too: your messages are deleted for everyone and your files are removed. Messages in chats you had already left stay, encrypted, until the 365 days end. Copies that others saved are theirs.

---

## What we never ask for

- **Message content of other services.** Gmail uses the `metadata` scope — senders, counts, timestamps. Never bodies. Slack gives us presence and counts. Never messages.
- **What is inside your Dropbox files.** We ask for file names, folders and dates only. The relay holds these in memory so it need not list everything again, clears them within an hour of your last visit, and never writes them to disk.
- **Payment initiation.** Financial connections are read-only. DayFlow cannot move your money, which removes the highest-consequence failure mode from the product entirely.
- **Health data on our servers.** Apple Health and Health Connect data is device-only and architecturally cannot reach the relay. An egress test asserts it.

## What we do not do

- **No advertising.** There is no ad tier and will not be one — that removes the structural incentive rather than merely promising restraint.
- **No data brokerage.** We do not sell, rent, or share your data. There are no "anonymized data partnerships."
- **No training on your data.** The LLM provider operates under a zero-retention contract; prompts and completions are not persisted and are not used for training.
- **No session replay.** Disabled in error tracking, regardless of masking options.

---

## Messenger: your name and online status are visible

If you turn on DayFlow Messenger and you are 18 or older, **every other messenger user who is 18 or older can see the name you chose for messages and whether you are online**, and can ask to be your contact. You see the same of them in the People list.

- Your email address and account ID are never shown.
- **Leaving:** People → *Remove me from People* takes you off the list and deletes your online mark at once. You are then neither listed nor shown online, and you no longer see the list until you join it again. Contacts, chats and requests already sent stay. The limit record of requests you sent from the list is kept for a day.
- You are listed only after DayFlow has shown you this notice. If you turned messaging on earlier, that happens when you open People and choose "Show me in People".
- "Online" means DayFlow is open with messaging on. The server keeps that mark for 90 seconds and no history of it.
- People under 18 are not listed and cannot see the list. If you block someone, or they block you, neither of you sees the other in it.

---

## Telemetry

**Opt-in, off by default.** The product is complete without it, and nothing — no feature, tier, or quality improvement — is withheld from users who decline.

When enabled:
- **No raw values ever leave the device.** Not step counts, not balances, not event titles. Telemetry carries interaction *shapes*: "a hero verdict was 👍 on a widget of type X at tier Y."
- Local differential privacy with randomized response on the sensitive subset
- A **k ≥ 50 anonymity floor** before any cohort is reported
- Aggregated into daily rollups on-device before transmission; no event stream, no timestamps finer than the hour
- **Inspectable.** A settings screen shows the literal contents of your last transmission, in full. Letting you read the packet is the strongest consent mechanism we know of.

The **replay corpus** — consented signal histories used to test the engine — is a separate, explicitly consented, compensated, and revocable program with its own flow. It is not covered by the telemetry toggle.

---

## Your controls

| | |
|---|---|
| **Export everything** | One click. SQLite + JSON + rendered snapshots. Your data in a form you can actually use. |
| **Delete everything** | One click, self-service, 30-day grace window, then irreversible. |
| **Disconnect one source** | Disconnects, revokes upstream where the provider's API allows, and **purges that source's signals immediately** — not on a retention schedule. |
| **Revoke a device** | Immediate; the server refuses it from then on. It keeps what it had already downloaded, so DayFlow suggests changing your sync passphrase too. |
| **Delete the synced copy** | One click, any time. Content on your devices stays. |
| **Turn off AI** | Completely, with no loss of core function and no nagging to re-enable. |
| **Privacy mode** | `⌘⇧P` — values become shape-only on every surface including Lock Screen widgets. |

## Retention

| Class | Default | Configurable |
|---|---|---|
| High-cadence sensor samples | 35 days raw, then hourly rollups | Yes |
| Transactions, events | 400 days | Yes |
| **Text content** (subjects, snippets) | **7 days** | Yes, max 90 |
| Derived metrics, baselines | Indefinite (small, rebuildable) | — |
| Alerts | 400 days (needed for the precision metric) | — |
| Briefs | Indefinite, user-deletable | Yes |
| Relay delivery buffer | **72 hours hard** | No |

Text content gets the shortest window deliberately: it is the most sensitive class, and widgets need metadata, not prose.

## Subprocessors

Seven at GA, deliberately: cloud host, object store (backups), transactional email, error tracking (PII-scrubbed, replay off), push (APNs/FCM), the LLM provider (Plus only, zero-retention), and Plaid (Plus finance only). A public versioned list with 30 days' notice before additions. **Every subprocessor is a party to your dossier** — the number is kept small on purpose.

## Regulatory

GDPR/UK GDPR (contract basis for core, consent for optional; self-service DSAR; DPIA completed before GA). CCPA/CPRA (no sale or share). PSD2 via Plaid as the regulated AISP — **DayFlow is not an AISP**. **HIPAA does not apply**: we are not a covered entity or business associate, and health data is device-sourced consumer wellness only. 13+ (16+ where local law requires).

Questions: **privacy@dayflow.my**
