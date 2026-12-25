---
phase: 04-chat-and-files
plan: 04
status: done
completed: 2026-12-25
---
# Phase 4 Plan 04: Page, Contacts and Invites Summary
`/messages` holds the setup dialog until this device is ready, then the chats; people become contacts by a link or a code.

## Commits
`3ffedaa` TrustNotice and ChangedContactQuestion (from 03-25), `8007c2c` contacts and invites, `36cdbf0` the page.

## How it fits together
- `MessagesPage` (small, lazy) loads `ChatsPage` only when ready. All of it is inside `MessengerBoundary`. `signOutGuard` is on the page.
- `messengerHost.ts` keeps the open client while another page is shown, and lets go when `closed` resolves. A flag in `localStorage` without IDs starts the client at the next app start if something is still to be sent.
- `keepInvite.ts` is the first import of `main`: the secret leaves the address before any other code runs and stays in this tab through sign-in and setup. It is bound to the first account that sees it, and forgotten at sign-out.
- `contactsApi.ts` also has `blocks`, `block`, `unblock` and `sendReport` for 04-06. Every refused invite reads the same.
- `PageActions` (`ChatsPage.tsx`) and `ContactActions` (`ContactsDialog.tsx`) connect the dialogs of 04-06. A missing callback hides its entry.

## Sizes (gzip)
Page 27,965 of 61,440 B (new row). First-load growth 950 of 1,024 B. Package JS 369,075 B; its ceiling is now 400,000 B.

## Deviations
- `Popover` moves up near the lower edge of the window, because the message menu was cut off.
- The perf script measures lazy pairs with one function.

## Bookmarked
- Sign-in through Google lands on the overview; the invite is kept and waits on `/messages`.
- Not confirmed: that the production web server answers `/messages` with the app (also after a reload).
- Wording without a spec entry: "New chat" dialog, "Sign in to use the invite".
- "Message settings" appears in the page menu only with 04-07.
