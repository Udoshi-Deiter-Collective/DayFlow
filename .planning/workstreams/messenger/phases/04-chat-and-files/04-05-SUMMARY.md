---
phase: 04-chat-and-files
plan: 05
status: done against this branch's package; the rest works with a fake until 04-03 is merged
completed: 2026-12-25
---
# Phase 4 Plan 05: Chat List, Conversation and Writing Summary
Two new people met by an invite link and wrote to each other in the built app against real servers.

## Commits
`558ffdb` list, conversation, writing field; `b0988c1` browser tests; the live test is the commit before this summary.

## What holds
- A text leaves the field only after the package took it. A refusal keeps it and says "Not sent". An edit does not touch the unsent text.
- Texts and names are only children of elements. Addresses in messages are plain text.
- The list does not move while focus or pointer is in it. The conversation keeps its place while older or new messages arrive.
- Read marks go out only with the window visible, focused and at the end of the chat.
- C1 is asked before sending to anyone who changed after a comparison.

## Checks
Unit tests; `messenger-chat` and `messenger-contacts` with axe, both themes, 1280 and 320px, keyboard. Live: `browser-app-chat` 1 of 1, `browser-app-restore` 5 of 5.
Not run live after the change to `openApp`: `browser-app-setup`, `browser-app-sign-out`.

## Works only with the fake until 04-03 is merged
"Waiting for you", "Nothing to answer", order, groups, names of non-contacts, drafts after a reload (`notYet.ts` keeps them in memory), C1 and C2. Until then the first message is refused while the other person has not opened the chat; the text stays in the field.

## Bookmarked
- An edit in progress is lost when the chat is left; the message itself is not.
- Someone who left and never wrote may be called "Someone".
- "Getting new messages…" is not shown.
- Wording without a spec entry: "You can't write on this device right now."
