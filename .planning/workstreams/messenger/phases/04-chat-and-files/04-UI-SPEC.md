---
phase: 4
slug: chat-and-files
workstream: messenger
status: accepted
shadcn_initialized: false
preset: none
created: 2026-12-24
---

# Phase 4: UI Design Contract (accepted by the product owner on 2026-12-24)

> **Text inside the wireframes is proposed final wording.** `{braces}` are filled in at run time. `[ Button ]`, `[[ Primary ]]`, `[! Destructive !]`. Order on the page is order in the DOM.
> **[T]** = needed for the first trial by adult test accounts. **[L]** = later in Phase 4.
> Covers MSG-164, 165, 166 and the open screens of MSG-155, 156, 159.

## 1. Rules and look

Everything in `03-UI-SPEC.md` sections 1 to 4 applies: one screen for "no" (U1), nothing technical in the text, safe button first, type sizes 20/16/14 (weights 400 and 600), spacing 4/8/12/16/24, 44px targets, focus on the `h3`. Phase 4 adds:

1. **Nothing nags.** No numbers of unread messages, no red, no sound, no "typing…", no "online" or "last seen". The app neither sends nor shows typing. Push and board signals are Phase 5.
2. **Never a reason about the other person.** A refusal never mentions a block, an age, or a code being needed.
3. **Never say more than is true.** Delete, block and leave each say what they can't undo.
4. **The list doesn't move under your hand.** New messages wait behind a button while someone reads further up, and the chat list doesn't reorder while it has focus or the pointer.
5. **Privacy Curtain** hides names, message text, file names and pictures through `MaskedText`. The writing field is covered too, with "Turn off Privacy Curtain to write."

| Part | Look |
|------|------|
| Page (60%) | `--df-ui-surface-container` |
| Chat list, others' messages, group and contact rows (30%) | `--df-ui-surface-container-low`, 1px `--df-ui-outline-variant` |
| Own messages | `--df-ui-surface-container-high`, aligned to the end, labelled "You" for screen readers |
| Accent (10%), one per view | Only the primary button: "Send" in a chat, the main button on other screens |
| Waiting for you | Name at weight 600, small dot in `--df-ui-primary-strong`, and the words "Waiting for you". Never the dot alone |
| Not sent | `triangle-alert` and words, `--df-ui-warning-container`. Not red: it can be repaired |

**Reused:** `Dialog`, `Field`, `ErrorLine`, `.df-auth-btn`, `.df-tasks__notice`, `MaskedText`, `TrustNotice`, `MessengerScreen`, `Icon`. No new UI library. Icons `messages-square`, `users`, `plus`, `reply`, `ellipsis`, `paperclip`, `send`, `trash-2`, `arrow-left`, `link-2` exist; `triangle-alert` comes with Phase 3.
**New:** `ChatList`, `Conversation`, `MessageItem`, `MessageMenu`, `Composer`, `ReportPreview`. Everything else is a `Dialog` made of existing parts.

**Where it lives.** A modal window over the view that is open (the owner's decision of 2026-12-25; before, a full page). The topbar button opens it, and "Minimize" or Escape takes it back there; the open chat is remembered. `/messages`, as in invite links, opens the window over the board. Phase 3's setup, recovery and device screens stay in the dialog. Once this device is ready, the topbar button opens this window instead of D1; D1 is reached from the page's menu "…".

## 2. M1. Chat list and conversation [T]

**Desktop and tablet, from 761px:** list 320px wide (280px below 1100px) beside the chat. Message text at most 60 characters wide.

```
+----------------------------+--------------------------------------------+
| Messages       [+ New] [...]| Maria                                [...]|
|                            |--------------------------------------------|
| WAITING FOR YOU            |            [ Show earlier messages ]       |
| * Maria              2 h   |                                            |
|   Are you coming on...     |  ------------ Tuesday, 23 Dec -----------  |
|   Waiting for you          |  Maria                                     |
| * Hiking group       1 d   |  +----------------------------------+      |
|   Ben: Can you bring...    |  | Shall we meet on Saturday?       | [...] |
|   Waiting for you          |  +----------------------------------+      |
|                            |  14:02                                     |
| OTHER CHATS                |      +-------------------------------+     |
|   Tom                3 h   | [...]| Yes. When?                    |     |
|   You: See you then        |      +-------------------------------+     |
|                            |                           14:10 · Read     |
| INVITATIONS AND REQUESTS   |  ------------------ New -----------------  |
|   Ann invites you to a     |  Maria                                     |
|   group      [ Look ]      |  | Are you coming on Sunday too?   | [...] |
|                            |--------------------------------------------|
| [ Contacts ]               | Write to Maria                             |
|                            | [_______________________________] [[Send]] |
+----------------------------+--------------------------------------------+
```

**Phone, 760px and narrower, down to 320px:** one at a time. The back button returns to the same row.

```
+--------------------------+    +--------------------------+
| Messages      [+] [...]  |    | [<] Maria          [...] |
| WAITING FOR YOU          |    | [ Show earlier messages ]|
| * Maria            2 h   |    | ---- Tuesday, 23 Dec --- |
|   Are you coming on...   | -> | Maria                    |
|   Waiting for you        |    | | Shall we meet on     | |
| OTHER CHATS              |    | | Saturday?            | |
|   Tom              3 h   |    | 14:02              [...] |
|   You: See you then      |    |--------------------------|
| [ Contacts ]             |    | [________________] [Send]|
+--------------------------+    +--------------------------+
```

**Order.** "Waiting for you" first, the longest wait on top. Then "Other chats", newest on top. A chat waits if:
- two people: the last message is from the other person;
- group: someone replied to one of your messages and you haven't written since.

Other new group messages show the dot and "New", without moving the chat up. The chat menu has **"Nothing to answer"**, which takes a chat out of "Waiting for you" until the next message.
**Amount.** A chat opens with the last 30 messages, at the "New" line if there is one. "Show earlier messages" adds 30. No endless scrolling. The chat list shows 30 chats, then "Show more chats".
**New messages while reading further up:** a button above the writing field, "New messages below". No jump.

| State | What is shown |
|-------|---------------|
| No contacts | **No chats yet.** Messages only work with people you both agreed on. Make an invite and send it to someone you know. `[[ Invite someone ]]` `[ I have an invite ]` |
| Contacts, no chats | **No chats yet.** Choose a contact to start. `[[ New chat ]]` |
| No chat chosen (desktop) | Choose a chat on the left. |
| New, empty chat | Only you and {Maria} can read what you write here. |
| Loading | G1 the first time. After that the list from this device, with "Getting new messages…" in the status region. No grey placeholder rows |
| Offline | One line above the chat: "You're offline. You can read and write. Messages are sent when you're connected again." |
| Refused or outage at opening | U1 |

**The other person hasn't joined yet.** Someone's device can only receive a message after it has opened the new chat once. Until then: "{Maria} hasn't opened this chat yet. Your message waits on this device and is sent when {Maria} has opened it and DayFlow is open here."
**The other person has left.** "{Maria} left this chat. You can't write here any more." The words are the same after leaving, removing and blocking. The writing field is gone; reading still works.

**Keyboard and screen reader.** Landmarks "Chats" and "Chat with {Maria}". Each list is one tab stop: arrow keys move, Enter opens. In the chat, arrow keys move from message to message and Enter opens the menu. Enter sends, Shift+Enter makes a new line; on phones Enter makes a new line. Escape closes a menu or goes back to the list. New messages in the open chat are read out once, politely: "Maria: Are you coming…", with the curtain on only "New message". At 320px and 200% zoom nothing scrolls sideways.

## 3. M2. One message

### The menu [T]

The button `[...]` is always visible, not only on hover. Its name includes the message: "Actions for Maria's message, 14:02".

```
Someone else's message        Your own message
+--------------------+        +--------------------+
| Reply              |        | Reply              |
| React              |        | React              |
| Copy text          |        | Copy text          |
|--------------------|        | Edit               |
| Report             |        | Delete             |
| Block Maria        |        |--------------------|
| Leave this chat    |        | Leave this chat    |
+--------------------+        | Report or block... |
                              +--------------------+
```

So block, report and leave are two actions away from every message. "Report or block…" opens the person in a chat of two, and the list of people in a group.

### States
```
Waiting (offline or not our turn)     Not sent
+--------------------------+          +--------------------------+
| See you at 8             |          | See you at 8             |
+--------------------------+          +--------------------------+
Waiting to be sent                    /!\ Not sent. Try again later.
                                      [ Try again ] [ Delete ]

Reply                                 Edited, with reactions
+--------------------------+          +--------------------------+
| | Maria: Shall we meet   |          | At nine, not eight       |
| | on Saturday?           |          +--------------------------+
| Yes. When?               |          14:10 · Edited
+--------------------------+          [ thumbs up 2 ] [ heart 1 ]

Can't be opened                       Deleted
+--------------------------+          +--------------------------+
| (?) This message can't   |          | Maria deleted this       |
| be opened on this device.|          | message.                 |
| [ Why? ]                 |          +--------------------------+
+--------------------------+
```

| State | Contract | |
|-------|----------|---|
| Sending | The message appears at once. "Sending…" only after 1 second | T |
| Sent | The time only | T |
| Read | "Read" under your last read message, in a group "Read by 3", which opens the names. Only text, no coloured ticks | T |
| Waiting | Kept through a reload and a closed browser. Sent once, in the order written | T |
| Not sent | The same words for every reason. Later messages in this chat wait behind it, so the order stays. "Delete" removes it only here, because nobody has got it | T |
| Can't be opened | "Why?" says: "It may have been sent while you were signed out everywhere, or this device doesn't have the key yet. Some messages open later by themselves. If not, ask {Maria} to send it again." | T |
| Arrived without protection | `TrustNotice` from C2, never the text itself | T |
| Reply | Quotes up to 2 lines. Pressing the quote goes to that message. If it is gone: "The earlier message isn't available" | T |
| Reaction | Six choices: thumbs up, heart, laughing, surprised, sad, thank you. Buttons with a name and a number: "Thumbs up, 2 people, you too". Pressing yours again removes it. A reaction never makes a chat wait | T |
| Edit | The text goes into the writing field with "Editing your message" and `[[ Save ]]` `[ Cancel ]`. Then "Edited". Earlier versions aren't shown, but a changed copy may be on others' devices | T |
| Unsent text | Stays with its chat on this device, encrypted, until it is sent | T |

**Delete [T]**

```
Delete this message?
It disappears from this chat for everyone who is still in
it. Someone may already have read or copied it.

[[ Keep it ]]  [! Delete for everyone !]
```

With a file, add: "The locked file stays on DayFlow's server until {23 March}. Nobody can open it without this message." Deleting others' messages isn't offered, also not to the person who made the group.

**Day dividers and "New".** Real headings between days: "Today", "Yesterday", then the date. The "New" line stays in place until the chat is closed.
**Contact notices.** C2 appears as one line under the chat's name. C1 opens before the next message, as Phase 3 describes; the text stays in the field. [T]
**Read marks setting [T].** Page menu "…", then "Message settings": a switch, "Show others when I've read their messages. If this is off, you don't see it from others either." The same place holds the name for messages, "Blocked people" and "Devices and recovery key".

**Keyboard and screen reader.** The menu uses arrow keys, Escape returns to the message. A state is part of the message's text, and "Not sent" is read out as an alert once. On 320px the menu opens as a dialog at full width.

### M3. Files [L, first after the trial]

```
Before sending                          In the chat
+--------------------------------+      +--------------------------+
| photo.jpg · 4.2 MB   [Remove]  |      | [picture, or file icon]  |
| Locked on this device before   |      | photo.jpg · 4.2 MB       |
| it is sent. Can be opened      |      | Until 24 March           |
| until 24 March (90 days).      |      | [ Download ]             |
+--------------------------------+      +--------------------------+
[ Text to go with it ] [[ Send ]]
```

- Up to 100 MB each. Too large: "This file is larger than 100 MB. Choose a smaller one."
- Upload: `<progress>` with "Locking" and "Sending", and `[ Stop ]`. After a break: "Not sent. Try again later."
- Pictures (JPEG, PNG, GIF, WebP) load after "Show picture", because each one costs data. **Everything else only downloads.** HTML and SVG are never shown inside DayFlow. For files that can run programs: "Open this only if you expected it from {Maria}."
- Expired: "This file is no longer available. Files are kept for 90 days."
- Voice notes: record button, visible recording state, listen before sending. The microphone starts only when pressed.
- "Attach file" is a button; dragging a file in is an extra, never the only way. A picture without a description is read out as "Picture from Maria, photo.jpg".

## 4. M4. Contacts [T]

```
Contacts                                             (x)
--------------------------------------------------------
[[ Invite someone ]]   [ I have an invite ]
Wants to be your contact
  Ben                         [ Accept ] [ Decline ]
You asked
  Tom · No answer yet                   [ Withdraw ]
Open invites
  Link · until 26 Dec, 14:30              [ Cancel ]
Your contacts
  Maria                       [ Write ]  [ ... ]
```

The menu of a contact: Compare emoji (E1), Report, Remove contact, Block. Without shared messages, "Report" isn't offered (see section 8, no. 5).

### Invite
```
Invite someone
How do you want to do it?
( ) Send a link
    Works for 3 days, for one person.
( ) You're together: show a code
    Works for 5 minutes. Read it out or show it.

[[ Make invite ]]  [ Cancel ]
```

```
Your link                          Your code
[ https://…/messages#invite=… ]    7K2QF-M9XR4
Send it only to the person you     Ask the other person to open
mean. Whoever opens it first can   Messages, Contacts, "I have an
use it. You still decide before    invite", and type it.
they become a contact.
                                   Works until 14:35.
You can't see this link again
after closing.

[[ Copy link ]] [ Share… ] [ Done ]    [[ Done ]] [ Make a new code ]
```

- No countdown, only the end time. "Share…" uses the device's own share window and appears only where the browser has one.
- Refused: "You can't make an invite right now. DayFlow allows a few new invites a day. Try again tomorrow."
- A QR code with the same content follows later. [L]
- **Neutral about age.** Both ways are always offered to everyone with the same words. Nobody is told that a certain pair needs the code.

### I have an invite
```
Use an invite
Link or code
[______________________________]
The other person will see your name for messages, "{Sam}",
and decides whether to accept.

[[ Send request ]]  [ Cancel ]
```

| Case | Text |
|------|------|
| Sent (the name is known only now) | Request sent. {Maria} has to accept it. After that, you'll find {Maria} in your contacts. |
| Any refusal | This invite can't be used. Ask the person for a new one. |
| Opened by link, messages not set up | The normal setup first; the invite is kept in this tab and shown again afterwards |

**Accept or decline**

```
Ben wants to be your contact
Ben asked on 23 December, with an invite from you. The
name is what this person typed. DayFlow doesn't check it.
After you accept, you can both write to each other.

[[ Accept ]]  [ Decline ]  [ Block ]
```

Below the buttons: "Ben isn't told if you decline." The request just disappears from Ben's list. If accepting is refused: "This didn't work. Try again later."

**Keyboard and screen reader.** Accessible names include the person: "Accept Ben". The code is read out character by character. After Accept or Decline, focus goes to the next request or the heading. At 320px the buttons stack under the name.

## 5. M5. Groups

### New group [T]

```
New group
Name of the group
[______________________________]
Only people in the group can read it.
Add people from your contacts (up to 10 now, more later)
[ ] Ben      [ ] Maria      [ ] Tom
Everyone in the group sees the names of all the others,
also of people they don't know. Each person agrees before
they join.

[[ Make group ]]  [ Cancel ]
```

Refused: "This group can't be made with these people right now. Nobody was invited." No name is singled out. Adding later: "{Ben} can't be added right now."

### Invitation to a group [T]

```
Ann invites you to a group
You'll see the name of the group and who is in it after
you join. The others will see your name, "{Sam}".
You can leave at any time.

[[ Join ]]  [ Decline ]
```

The group's name and people can't be shown earlier: the name is locked, and the server doesn't tell people who are only invited. Refused: "You can't join this group right now."

### Group details [T]

```
Hiking group                                    [ Rename ]
Made by Ann · 5 people
You
Ann
Ben                                                [ ... ]
Lea · Not a contact                                [ ... ]
Tom · Invited

[ Add people ]
[ Leave group ]
```

- The menu of a person: Write (contacts only), Report, Block, and for the person who made the group: Remove from group.
- **If the maker has left**, "Remove" doesn't exist, and a line says: "Ann made this group and has left. Nobody can remove people now. You can leave, or make a new group."
- Up to 50 people. Rename shows in the chat: "Ben changed the name to {Hiking 2027}". [L]
- Until a new member's device has the name, the group is called "Ann, Ben and 3 others".
- Lines in the chat for joining and leaving: "{Tom} joined." "{Lea} left." Never a reason.
- When this person can't write but may still read: "You can't write in this group right now. You can still read it or leave." The same words for every cause, also when two people are left who aren't contacts.

### Leave [T]

```
Leave "Hiking group"?
You won't get new messages, and this group disappears from
your list. What you wrote stays with the others. After
leaving, you can't delete it.
{If you made the group: Nobody can remove people after that.}
To come back, one of your contacts has to invite you.

[[ Stay ]]  [! Leave group !]
```

For a chat of two: "Leave this chat with {Maria}?", "{Maria} stays your contact. You can start a new chat later." The second and third sentences above stay.

**Keyboard and screen reader.** People are native checkboxes in a `fieldset`, with "3 people chosen" in the status region. After leaving, focus goes to the chat list. At 320px one person per row.

## 6. M6. Block, remove, report [T]

### Block
```
Block Ben?
- Ben can't write to you or invite you any more.
- Ben isn't told. Ben can see that you left.
- You leave every chat and group you share:
    Chat with Ben
    Hiking group (5 people)
    Book club (12 people)
- Open invitations to groups with Ben are declined too.
- If you unblock Ben later, you don't come back into these
  groups.
These chats disappear from your list. What you wrote stays
with the others, and you can't delete it after this. If you
want to report messages, do that first.

[[ Cancel ]]  [ Report first ]  [! Block and leave 3 chats !]
```

- The list comes from this device's own rooms that both have joined. Up to 5, then "Show all 9". Without shared chats that part is left out, and the button says "Block".
- Offline: "You need a connection to block someone." While the list is still loading, blocking works all the same, with the line "You also leave any other chat or group you share."
- Afterwards: "Ben is blocked. Leaving the shared chats usually takes a few seconds." The chats are hidden here at once.
- **Blocked people** (Message settings): name, date, `[ Unblock ]`. "Unblocking doesn't make {Ben} a contact again. For that you need a new invite."

### Remove a contact
```
Remove Tom from your contacts?
- You can't write to each other any more. Chats and groups
  with only the two of you end.
- You may also leave larger groups you share:
    Hiking group (5 people)
- Tom isn't told, but may notice.
- What you wrote stays. You can't delete it after this in
  chats that end.
- To be contacts again, you need a new invite.

[[ Cancel ]]  [! Remove Tom !]
```

**The word "may" is on purpose, and everyone sees the same text.** Between two adults, larger groups go on; between an adult and a minor, whoever removes the other leaves them. The app doesn't know the other's age group, and a different text would reveal it.

### Report

**Step 1**

```
Report Ben (1 of 2)
What is it about?
( ) A child is in danger or being harmed
( ) A threat or violence
( ) Sexual messages that aren't wanted
( ) Insults or harassment
( ) Spam or fraud
( ) Something else
What happened?
[                                        ]
Up to 1,000 characters. DayFlow can read this.
Which messages should DayFlow see?
[x] Ben, 14:02   Give me your address or...
[ ] You, 14:05   Stop writing to me.
[ ] Ben, 14:06   You'll regret it.
[ Show earlier messages ]

[[ Look at the report ]]  [ Cancel ]
```

**Step 2: exactly what is sent**

```
This goes to DayFlow (2 of 2)
DayFlow can read everything in this box. Nothing else from
your chats is sent.
+------------------------------------------------------+
| About: Ben                                           |
| Topic: A threat or violence                          |
| What happened: "He won't stop asking where I live."  |
|                                                      |
| 1 message                                            |
| Ben · 24 December 2026, 14:02                        |
| Give me your address or I'll find it myself.         |
+------------------------------------------------------+
Also sent: your account, and the internal numbers of these
messages and of the people who wrote them. The names above
are not sent.
Ben isn't told. DayFlow deletes the report 180 days after
the case is closed, unless the law requires longer.
If someone is in danger now, call your local emergency
number. DayFlow can't send help.

[[ Send report ]]  [ Back ]
```

After sending: "Report sent. A person at DayFlow will read it." `[[ Done ]]` `[ Block Ben ]`

- The message from which the menu was opened is ticked, no other. At least 1 and at most 50.
- The preview and the bytes sent are built from the same object. A test compares them.
- A message over 8,192 characters shows its shortened text and "Shortened. Only this part is sent." An edited message is sent as it stands now.
- A file: "File: photo.jpg. The file itself isn't sent."
- Too large: "This report is too large. Choose fewer messages." Daily limit: "You've sent as many reports as one day allows. Try again tomorrow." Offline: "You need a connection to send a report. Your choices stay here." All stay on the page.

**Keyboard and screen reader (all of M6).** Each opens as a `Dialog` with focus on the heading, never on a button. The list of groups is a real list and is part of the dialog's description. In step 1 the messages are native checkboxes, whose name is sender, time and text. A click outside doesn't close step 1 or 2. At 320px buttons stack in the order shown.

## 7. Other networks

Not in Phase 4. Links that open WhatsApp and similar apps are MSG-172 in Phase 7, and nothing from there is ever read or shown here. The only link to the outside now is "Share…" for an invite.

## 8. Trial, and what doesn't fit yet

**First trial (adult test accounts):** M1, M2 without files, M4 with link and code, M5 with a name set at the start, M6 complete. Block and report belong to it: PRD §18.6 says they ship with the first message.
**Next in Phase 4:** M3 files and pictures, then voice notes, renaming groups, QR code.
**With the minors setting, after counsel (H-5):** the screens don't change. That is why their wording is neutral already.

**Conflicts between requirements and the server's rules of today**

| # | Conflict | Proposal |
|---|----------|----------|
| 1 | **Names in groups.** A group can hold people who aren't one's contacts. No server path returns their names. After a removal or block, the name is gone from the contact list too | A relay route that gives the chosen names of the people in a shared group. Names seen once stay stored, encrypted, on the device. **Blocks the trial of groups, not of chats between two** |
| 2 | **Reactions, replies and edits.** The server refuses readable reactions, but lets `m.relates_to` pass in readable form, and the SDK reads relations, the emoji included, from that readable part | The client keeps the whole relation inside the encrypted part and joins it up itself. To be tried early: it affects how the SDK groups edits and reactions |
| 3 | **Group names** can only travel as encrypted messages. Someone who joins later can't read them | The person who invited sends the name again after the join. Until then a name made from the members |
| 4 | **Removal.** The rule asks an adult and a minor to see the list of groups they leave. The client can't know the other's age group, and may not show it | The same text for everyone, with "may" (M6) |
| 5 | **Reports** need at least one message with text and a reason. A person can't be reported for a name, an invitation, a request, or a file alone | Trial: as it is; a file is reported by its name. Before launch: allow a report without messages |
| 6 | **Block list.** Phase 2 asks to list invitations to rooms that hold the other person too. The client can't see who is in a room it is only invited to | One general sentence, as in M6 |
| 7 | **File expiry.** PRD §13.8 says 90 days for files and 365 for messages. Synapse has neither set | Set both before M3 promises a date |
| 8 | **Delete after the end.** Once a contact has ended or a group is left, the server refuses deleting one's own messages | Said before leaving, blocking and removing |
| 9 | **Invite address.** The app's router sends `/messages/invite/…` to the overview | `/messages#invite=…`; the secret part never reaches a server log. The app removes it from the address bar at once |
| 10 | **Phase 3 row 16** opens the device list for a ready device | It opens `/messages` from Phase 4 on |

## 9. Words
Main action: "Send"; on an empty list "Invite someone". Error for one message: "Not sent. Try again later.", for everything: U1. Destructive: "Delete for everyone", "Leave group", "Remove {Tom}", "Block and leave {3} chats", always after the safe button.
Always say contact, chat, group, name for messages, waiting for you. "Invite" is for a new contact, "invitation" for a group. Never: friend, room, username, token, unread.

## 10. Questions for the product owner

1. **When does a chat count as "waiting for you"?** Recommendation: between two people, when the other wrote last; in a group, only when someone replied to you. "Nothing to answer" clears it. Otherwise lively groups would always be on top.
2. **May everyone in a group see the names of all the others, also of strangers?** Recommendation: yes, and say so before someone joins. Without it a group shows people without names. It needs a small addition on the server.
3. **Do chats disappear from your own list after a block or after leaving?** Recommendation: yes for the trial, with "Report first" offered before. The alternative, a read-only copy on this device, keeps evidence but also keeps hurtful messages close.
4. **Are read marks on at the start?** Recommendation: on, with a switch that works both ways: whoever hides theirs doesn't see others'. The PRD only says that they can be turned off. Off at the start would be calmer, but few people would find them.
5. **Can the first trial start without files?** Recommendation: yes. Text, groups, block and report first, files straight after. Phase 4 isn't finished until files work.
