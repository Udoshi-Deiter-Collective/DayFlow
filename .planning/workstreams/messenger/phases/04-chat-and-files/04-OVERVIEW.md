# Phase 4: Overview

## Order
| Wave | Plans | Needs from Phase 3 |
|---|---|---|
| 1 | **04-01** Relations inside the encryption, read marks (settles conflict 2) · **04-02** Names in groups, test accounts, limits (settles conflict 1) | 04-01: 03-05, 03-06. 04-02: nothing, can start today |
| 2 | **04-03** Waiting messages, groups, order · **04-04** Page `/messages`, contacts, invites | 04-03: 03-07. 04-04: 03-22, 03-23 |
| 3 | **04-05** List, chat, message, writing · **04-06** Dialogs for groups, block, remove, report | `TrustNotice`, `ChangedContactQuestion` of 03-25 |
| 4 | **04-07** Connect, three accounts live, trial files, full run. **End of Part A** | 03-24 (restore only), 03-26 |
| 5 to 7 | **04-08** Files in the package · **04-09** Files and pictures · **04-10** Voice, rename, QR, full run. **End of Part B** | – |

Two plans of one wave share no file. Each gets its own worktree in `work_folder/`, and is rebased before the merge. **Live tests run one at a time on this machine:** ports and Compose project are fixed. 04-08 may start in wave 3.

## Phase 3 beside and before Part A
- **Can start now, beside 03-05 to 03-07:** 03-21 (touches the web app only), then 03-22 against `contract.ts`. Their verify commands compare with the summary of the plan before (03-20, 03-21): use the commit at their start instead.
- **After 03-06:** 03-23. **After 03-07:** 03-24 Task 1 and the restore part of its Task 3, then 03-26. These run beside 04-01 to 04-04; `WorkspaceApp.tsx` belongs to 04-04 or 03-26, one after the other.
- **Can wait until after the trial:** 03-18 completely with N1, 03-20, D1 to D3, and from 03-26 the live cases about deleting an account.
- **Only if the product owner agrees (question 2):** the emoji comparison (second half of 03-19, E1 to E5 in 03-25). From 03-19 keep `people.ts` and the sending only to confirmed devices; from 03-25 keep `TrustNotice` and `ChangedContactQuestion`.
- **Not to be shortened:** 03-07 (rescue), 03-23, and the deletion at sign-out in 03-26.

Shortest path: 03-05, 03-06, 03-07, 03-19 (half), 03-21, 03-22, 03-23, 03-24 (half), 03-25 (two components), 03-26, then 04-01 to 04-07.

## Decisions covered
| | Plans | | Plans |
|---|---|---|---|
| D-01 waiting | 04-03, 04-05 | D-05 files after the trial | 04-08 to 04-10 |
| D-02 names | 04-02, 04-06 | D-06 screens | 04-04 to 04-06, 04-09, 04-10 |
| D-03 chats disappear | 04-03, 04-06 | D-08 list before a block | 04-06, 04-07 |
| D-04 read marks | 04-01, 04-06 | D-07, D-09 speed, order | all; 04-07 deploys nothing |

Conflicts of the design: 1 → 04-02; 2 → 04-01; 3 → 04-03; 4, 6, 8 → 04-06 (words); 5 → stays for before launch; 7 → 04-08; 9, 10 → 04-04.
Provider of cryptography: 04-03 extends D-04 to local chat records (WebCrypto), 04-08 adds `matrix-encrypt-attachment`. Nothing of our own.

## Needed from the product owner
1. **Where the trial runs.** On `www.dayflow.my` the whole branch with its migrations goes live, against "production is not touched before Phase 8", and the server name is used up for good. Recommended: an address of its own, `trial.dayflow.my`, with its own database and Synapse from the same files. It needs two DNS names (`trial.` and `matrix.trial.dayflow.my`), and its data can be thrown away.
2. **Trial without comparing emoji?** Recommended: yes. The entry is then missing from the contact menu until it is built.
3. **Server name** (H-2): `dayflow.my`, only when the trial runs on the live site. It can never change.
4. **Three or more adult test accounts,** approved, each with a mailbox, and the word to switch on.
5. Before Part B ends: files are deleted 90 days after they were **last opened** (180 days at most). PRD §13.8 says 90.

## For a trial on the live site, test accounts only
| Part | What |
|---|---|
| DNS | `matrix.dayflow.my`, A record to the address of `www` (today 50.32.71.178). It does not exist yet |
| Certificate, Apache | Let's Encrypt for that name; `matrix.dayflow.my.conf.example` enabled. Public port 443 goes to 18443, as for `www`. No new port at the router |
| Synapse | Profile `messenger`: `synapse` on 127.0.0.1:8008, own Postgres without a port. Back up `synapse_data` and both databases |
| Policy path | `docker0` 172.17.0.1:18787 to the relay on 127.0.0.1:8787 (04-07). Without it every invitation is refused. Allow it in the firewall for Docker networks only |
| `www` in Apache | Refuse `/v1/internal/`; leave `/v1/messenger/` out of the log; ModSecurity exception for `/v1/messenger/reports` |
| `.env` | Keys from `scripts/messenger-keys.mjs`; server name `dayflow.my`; public URL `https://matrix.dayflow.my`; internal URL `http://127.0.0.1:8008`; minors `0`; `DAYFLOW_MESSENGER_ACCOUNTS` with the test accounts; `DAYFLOW_MESSENGER_ENABLED=1` last |
| Order | Backup, merge to `main`, Synapse with its module, relay with migrations, web, read-only check, two accounts, then all |
| Way back | Flag off **and** Synapse stopped. Data stays |

Testers must know: start again is missing, so whoever loses key and devices loses the messages and needs a new account.
