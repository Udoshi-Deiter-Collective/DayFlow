---
phase: 03-encrypted-client-core
plan: 31
status: done (lane together)
completed: 2026-12-25
---
# Phase 3 Plan 31: Canary Summary
After the whole life of a message, twelve places are searched for what only the two browsers may know. Each place first gets a control that arrives there the way real data does, and the search must find it.

## Commits
On `messenger/together`: `git log --grep "messenger-03-31"` (the places and the search; the life of a message).

## What was built
- `services/relay/integration/canary.ts`: `PLACES` (12, each `{ name, read, putControl }`), `foundIn`, `formsOf`, `examine`, `findings`. Forms: as written, JSON-escaped, URL-encoded, hex, base64 and base64url at three offsets, UTF-16 in both byte orders, bytes of a binary file. A recovery key also without spaces and as any two neighbouring groups. A key in base64 also as the bytes it stands for. Short codes only where they stand alone.
- `canary.test-cases.itest.ts` (26 tests): each form, each place with its control and a text never used, a worker's console line, every kind of browser store, a gzip file in a container, and that an unreadable place is an error.
- `browser-canary.itest.ts`: in the app as built: T1 to K4 for two people, an invite link, a chat, a message each way, a reload. On the test page, which shares the store: a sending that fails and is repeated, the backup, a restore in a new browser, seven emoji with the contact, a new recovery key ("seen"), a wait stopped by its email link, a wait that is used after 24 hours, starting again with a third key, the contact deciding about the changed identity, an unencrypted event that Synapse refuses, and a sign-out in the app.
- `safety-canary.itest.ts` uses the shared search and keeps every assertion.
- Test page: `lab.secrets()` hands the private keys to the test over Playwright's channel. `TestBrowser.everyLine()` and `addresses()`.
- `test-messenger-integration.mjs` builds the app for `browser-canary` too.

## The result (slot 5, 73 secrets)
| Place | Control, and how it gets there | Control found | Canary found | Exceptions |
|---|---|---|---|---|
| Relay database (`pg_dump`) | a name for messages, as T2 sends it | yes | nothing | none |
| Synapse database (`pg_dump`) | the ciphertext of an event | yes | nothing | Matrix tokens: Synapse keeps what it gave out |
| Redis (every value, and the dump after `SAVE`) | the ID of a running identity check | yes | nothing | none |
| Media storage of Synapse (every file) | a file uploaded over the proxy | yes | nothing | none |
| Relay log, `debug` | a request with the control in its query | yes | nothing | none |
| Synapse log, shipped level | the body of a request that is not JSON | yes | nothing | none |
| Proxy log (container and log files) | the method of a request | yes | nothing | none |
| Both Postgres logs | a failing statement | yes | nothing | none |
| Browser console, page errors, workers | `console.debug` from a page | yes | nothing | none |
| Requests of the browsers | the ciphertext that a browser sent | yes | nothing | Matrix tokens and the relay's token: sent with each request |
| Mail sink (every mail, raw) | the code of an identity check | yes | nothing | that code, and the link that stops a wait |
| Browser storage (localStorage, sessionStorage, IndexedDB, caches, cookies, addresses) | the Matrix device ID in the local records | yes | nothing | none |

Looked for: five message texts (one sent unencrypted and refused), three recovery keys of one person and one of the other, the private identity keys before and after starting again, backup keys, every room key, Matrix access and refresh tokens, the relay's token, the seven emoji and their names, the codes of the identity checks, the token that stops a wait. An exception that nothing needs fails the test. The name typed on T2 is in the relay's database and not at Synapse. No Matrix ID and no room ID is in what the pages wrote or told telemetry.

Shown once and reverted: `console.debug` of the text in `conversations.send` made the test fail, with "browser console | FOUND" for the two texts sent on the test page. The app runs the package from its build, which was not rebuilt for this.

## Deviations
- The proxy's shipped log format leaves out path, query and address on purpose, so a path cannot be its control. The method of the request is what it writes. The access log is read from the container's log files, not redirected.
- Synapse's shipped level writes no request line, so a room lookup's path cannot be its control. Synapse does write the body of a request that is not JSON, whole. That is the control, and it is now named in `deploy/synapse/README.md` as a way for a modified client to put its own text into that log.
- Request bodies that the browser sends as a file are not given to Playwright; the media storage covers what arrived.
- The comparison is confirmed before the identity changes, so the contact must decide ("send without checking") before both write on.
