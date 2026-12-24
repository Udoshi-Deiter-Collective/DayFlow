---
phase: 3
slug: encrypted-client-core
workstream: messenger
status: draft
shadcn_initialized: false
preset: none
created: 2026-12-24
---

# Phase 3: UI Design Contract

> How the screens of "Encrypted Client Core" look, read and behave. Governed by `DESIGN.md` (ADR-0013), PRD §15.5, §18.6, §19, and decisions D-01 to D-30 in `03-CONTEXT.md`.
>
> **Text inside the wireframes is final wording.** Text in `{braces}` is filled in at run time. `[ Button ]` is a button, `[[ Button ]]` the primary one, `[! Button !]` a destructive one. Order on the page is order in the DOM.

**In scope:** turning messaging on, recovery key, restore, new key, start again, own devices, emoji comparison, changed contact, sign-out warning, and the loading, offline, unavailable and error states.
**Not in scope:** conversations, contact lists, invites, blocking, reports, settings for name or receipts (Phase 4).

---

## 1. Rules for every screen

1. **One screen, one decision.** Going back never loses what was typed, except the recovery key once setup is stopped.
2. **Nothing is destroyed before the last button.** Every destructive screen says what is lost above the buttons. The safe choice comes first and has the primary style.
3. **One screen for "no".** A refusal and an outage lead to the same screen U1 with the same words (D-18). See section 6.
4. **Causes are named only when they lie on this person's own side:** offline, sign-in ended, browser not supported, open in another tab, own account scheduled for deletion, own setup changed.
5. **Nothing technical in the text.** Never shown: "cross-signing", "device ID", "cryptographic", "Matrix", "backup version", error codes, user or room IDs.
6. **No time pressure.** Nothing closes by itself. Sole exception: an emoji comparison ends after about 10 minutes because the protocol ends it. It can be started again with one button.
7. **Privacy Curtain:** contact names go through `MaskedText`. The recovery key is covered by the button "Show the key" until pressed.

---

## 2. Design system

| Property | Value |
|----------|-------|
| Tool | none. `components.json` does not exist; DayFlow has its own tokens and components (ADR-0013), so shadcn is not offered |
| Preset | not applicable |
| Component library | none; native elements and the components below |
| Icon library | `apps/web/src/workspace/ui/Icon.tsx` |
| Font | Source Sans 3, also for the recovery key |

### Reused

| Need | Existing piece |
|------|----------------|
| Frame, focus return, Escape | `Dialog` (`workspace/ui/Dialog.tsx`), opened by the existing topbar button in `WorkspaceShell.tsx` |
| Entry point | `MessengerDialog.tsx` stays the lazy entry. It must not load the SDK |
| Buttons | `.df-auth-btn` with `--primary`, `--soft`, `--danger` (`auth/auth.css`): 14px label, has a danger style |
| Text field, hint, error | `Field` and `ErrorLine`, today private to `sync/SyncDialog.tsx`, with `.df-tasks__field`, `__input`, `__hint`, `__error` |
| Radio group | `.df-tune-radios`, `.df-tune-radio` pattern (`tune/tune.css`): native `fieldset` and radios |
| Boxed notice | `.df-tasks__notice`; for lasting loss `.df-auth-danger-banner` |
| Saving a file | `downloadFile` (`state/contentFiles.ts`) |
| Hidden names | `MaskedText` (`privacy/MaskedText.tsx`) |
| Hidden text for screen readers | `.df-visually-hidden`, today in `hub.css` |
| Device labels, sign-out of a device | `authApi.listDevices()`, `authApi.revokeDevice()` |
| Asking the browser to keep data | Logic of `useStorageNotice`; its text speaks of tasks and pages, so the messenger has its own (section 5, K4) |

Icons in use: `key-round`, `download`, `copy`, `shield-check`, `circle-check`, `circle-help`, `clock-3`, `monitor`, `smartphone`, `refresh-cw`, `arrow-left`.

### Changes to shared code

| Change | Reason |
|--------|--------|
| Move `Field` and `ErrorLine` to `ui/Field.tsx`; add optional `error` (sets `aria-invalid` and links the text) and `multiline` | A second dialog needs them. Sync must look and behave as before |
| Move `.df-visually-hidden` to `workspace.css` | It is only available when the Hub stylesheet is loaded |
| `Dialog` gets an optional `closeOnBackdrop` (default `true`) | Today a click outside and the close button are the same call. A half-typed key must survive a slip of the mouse |
| Add the icon `triangle-alert` | DayFlow has no warning icon, and a warning may not rely on colour alone |

### New components (`apps/web/src/workspace/messenger/`)

| Component | Why nothing existing fits |
|-----------|---------------------------|
| `MessengerScreen` | Common layout: heading that takes focus, text, live region, button row. Prevents 20 different versions |
| `RecoveryKeyView` | The key has 12 groups of 4 characters and depends on capitals. The sync code view has neither numbered groups nor spelled-out reading |
| `StepProgress` | No progress display exists. Uses the native `<progress>` element |
| `MessagingDeviceRow` | `.df-acct-row` uses 12px text and has no trust state |
| `EmojiCompare` | Nothing comparable exists |
| `TrustNotice` | One-line notice about a contact, reused in Phase 4 |
| `SignOutGuard` | Sign-out starts in five places and needs one shared question (O1). Also asks D3 for "Revoke" in `AccountSecurityDialog` |
| `StartedAgainNotice` | Workspace banner that must stay until answered; a toast disappears after 30 seconds. Styled like `.df-tasks__notice` |

---

## 3. Visual contract

### Spacing

| Token | Value | Use |
|-------|-------|-----|
| `--df-space-2xs` | 4px | Label to field |
| `--df-space-sm` | 8px | Between buttons, icon to text |
| `--df-space-md` | 12px | Inside boxes, between key groups |
| `--df-space-lg` | 16px | Between blocks |
| `--df-space-xl` | 24px | Before the button row |
| `--df-layout-target` | 44px | Minimum height of every control |

Exceptions: the frame's own padding (18 and 20px in `.df-ws-dialog__head` and `__body`) stays unchanged. The dialog's close button is 32px today; inside the messenger dialog it becomes 44px.

**Overrides of reused classes**, all scoped to the messenger dialog, so other screens stay as they are:

| Class | Today | Here |
|-------|-------|------|
| `.df-auth-btn` | 40px high | at least 44px |
| `.df-ws-icon-btn` (close) | 32 x 32px | 44 x 44px |
| `.df-tune-radio` | 32px high | at least 44px, vertically centred |
| `.df-tune-radio__label` | `label-sm`, 12px | `body-md`, 16px |

**Values outside the scale that come with reused classes and stay:** 2px (`.df-tune-radio__text`), 10px (`.df-tasks__input` vertical, `.df-auth-danger-banner` gap), 14px (`.df-auth-danger-banner` sides, `.df-ws-dialog__head` bottom), 18 and 20px (dialog frame). New styles use the scale only.

### Typography

| Role | Token | Size / line | Weight |
|------|-------|-------------|--------|
| Screen heading, key groups | `--df-font-headline-sm` | 20 / 28 | 600 |
| Body, fields, radio labels | `--df-font-body-md` | 16 / 24 | 400 |
| Frame title | `--df-font-title-md` | 16 / 24 | 600 |
| Buttons, field labels, device names | `--df-font-label-md` | 14 / 20 | 600 |
| Hints, errors, states | `--df-font-body-sm` | 14 / 20 | 400 |
| Emoji pictures only | `--df-font-headline-lg` | 32 / 40 | 600 |

Four sizes, two weights. No 12px text, so `Dialog`'s `description` and `.df-ws-badge` are not used. Text lines are at most 60 characters wide.

### Colour

| Share | Token | Use |
|-------|-------|-----|
| 60% | `--df-ui-surface-container` | Dialog surface |
| 30% | `--df-ui-surface-container-low`, `--df-ui-glass-pill` | Key box, device rows, secondary buttons |
| 10% | `--df-ui-cta-top` to `--df-ui-cta-bottom`, `--df-ui-on-cta` | **Only** the one primary button per screen and the filled part of the progress bar |
| Destructive | `--df-ui-error-container`, `--df-ui-error`, `--df-ui-on-error-container` | Destructive buttons, box about lasting loss |
| Warning | `--df-ui-warning-container`, `--df-ui-on-warning-container` with `triangle-alert` | Unconfirmed device, changed contact, unfinished backup |
| Confirmed | `--df-ui-success-container`, `--df-ui-on-success-container` with `shield-check` | Confirmed device |

All tokens named in this document exist in `packages/tokens/generated/themes.css`; none has to be added. No raw colour values. Every state has an icon and words.

### Layout

- Dialog width 560px as today; single column.
- **Phone, 760px and narrower:** buttons stack at full width in DOM order. The key shows 3 columns, from 480px 4 columns.
- **E3 below 480px:** 2 columns, so 2 + 2 + 2 + 1 tiles, read row by row. From 480px: 4 + 3.
- **D1 below 480px:** each device row stacks: icon and name, last used, state, then the button at full width.

```
D1 at 320px                      E3 at 320px
+------------------------+       +----------+ +----------+
| [monitor]              |       |  {pic}   | |  {pic}   |
| Edge on Windows        |       |  Dog     | |  Key     |
| Last used today        |       +----------+ +----------+
| /!\ Not confirmed      |       |  {pic}   | |  {pic}   |
| [        Check       ] |       |  Tree    | |  Moon    |
+------------------------+       +----------+ +----------+
```

- **Focal points:** on K1 the key box, the only box on a lower surface, directly under the first sentence. On D1 the device list; an unconfirmed device comes first in it, with the warning style.
- **200% zoom and 320px width:** no sideways scrolling, nothing cut off, the dialog body scrolls. Buttons are not fixed to the edge, because they would cover text.
- Leave room for 35% longer text. Buttons may wrap to two lines.
- **Forced colours:** borders on key box, rows and emoji tiles stay visible; `<progress>` uses system colours.

---

## 4. Keyboard and screen reader

| Topic | Contract |
|-------|----------|
| Structure | Frame title "DayFlow Messenger" is the `h2`. Each screen has one `h3` with `tabindex="-1"` |
| Focus on open and screen change | On the `h3`. Never on a button, so that Enter cannot trigger anything by accident |
| Focus order | Heading, fields, helper buttons, first button, second button, close. The close button comes first in the DOM of `Dialog`; it is reached with Shift+Tab. This stays |
| Closing | Focus returns to the topbar button (built into `Dialog`) |
| Escape, close button, click outside | Close the dialog. On K1 and K2, Escape and the close button lead to X1. **Clicks outside are ignored** on K1, K2, P1, and on R1 once the field has content (`closeOnBackdrop={false}`). During K3 the work continues after closing |
| Enter | Submits forms with one field. Destructive buttons never have initial focus |
| Errors | `role="alert"`, linked to the field, focus moves to the field, typed text stays |
| Progress | One `role="status"` region. Announces a change of step, then at most every 10 seconds. Never single percentages |
| Recovery key | An ordered list with 12 entries. The visible group is `aria-hidden`; hidden text spells it, for example "capital E, small s, capital T, 7" |
| Emoji | An ordered list with 7 entries. The picture is `aria-hidden`; the name is text |
| States | Text such as "Not confirmed" is part of the row, not only an icon |
| Pasting | Allowed in every field, also on K2 (WCAG 3.3.8) |
| Focus ring | `--df-layout-focus-width` solid `--df-ui-primary-strong`, offset `--df-layout-focus-offset` |
| Motion | None needed. No spinner and no loop; progress moves in steps. With reduced motion, dialog and progress changes have no transition |

---

## 5. Screens

### Which screen opens

Checked from top to bottom. The first match wins. The messenger package reports these states as plain data; the interface never asks the SDK.

| # | State | Screen |
|---|-------|--------|
| 1 | Relay says `available: false`, or nobody is signed in and the note below does not exist | Today's text, unchanged (D-01) |
| 2 | The sign-in expired or was ended from elsewhere (a 401 from the sign-in refresh, without a chosen sign-out), and the note below exists | G4 |
| 3 | Browser lacks Web Locks, IndexedDB or WebAssembly | G3 |
| 4 | Browser reports that it is offline and nothing is loaded | G2 |
| 5 | Own account scheduled for deletion | G6 |
| 6 | Another tab owns the messenger | G5 |
| 7 | Relay's mark: messages were started again **by another device**, this device was approved before that, and it has not answered | A1 |
| 8 | This browser holds an open result record (below) | Check the real state, then the table below |
| 9 | This device answered "No", and nobody has started again since | A2 |
| 10 | No messaging profile saved | T1 |
| 11 | Profile saved, but messaging not allowed; or any refusal or outage | U1 |
| 12 | Server has keys, but certainly no usable recovery setup, and this browser does not hold the keys to repair it | I1. If another confirmed messaging device exists: L1 without "Enter my key" (D-11) |
| 13 | This browser's keys belong to an earlier setup | R1, reason "set up again" |
| 14 | Server has a complete setup, and this device lacks at least one of the three private identity keys | R1. If this device is already confirmed by emoji, first wait up to 10 seconds for the keys from the other device (G1, step "Connecting") |
| 15 | No keys on the server | K1 |
| 16 | This device holds its keys | D1. If it is not signed by its owner yet, the package signs it first |

Rows 1 to 7 and 9 to 11 need no messenger package. Rows 8 and 12 to 16 do, so G1 appears before them. Someone who cannot use messages never downloads the 2.2 MB.

**The note for row 2.** While messages are on, this browser keeps one note, "messages were on here", without account, name or ID. It stays only when a sign-in expires or is ended from elsewhere. **A chosen sign-out deletes it** with everything else, and today's text shows afterwards. The mark "sign-out started" (O1) tells the two apart. The next sign-in deletes the note too, whoever signs in. If the sign-in refresh gets no answer, row 2 does not apply; with the note present, U1 opens instead of today's text. The note never exists while the messenger has always been off, so D-01 holds.

**Result record.** Before K3 starts, this browser stores which path is running, for a new key also the reason ("lost", "seen" or "no backup"), when it began, and the **public** marks of the old setup: ID of the key storage, public identity key, backup version. They show later whether anything changed. **Never the recovery key or part of it.** The record belongs to one account, is stored with that account's local messaging data, and is deleted with every wipe of it. It is never applied to another account. The record ranks above U1 on purpose: U1 says "Nothing was deleted", which may be false after an interrupted start again.

| Real state found | Setup | New key | Start again |
|------------------|-------|---------|-------------|
| New setup complete, this device ready | K4 | K4 | K4 |
| Nothing changed | K1 with notice | K1 with notice | L2 with notice |
| A complete setup exists, but this device can't use it | Delete the record, continue at row 9 | The same | The same |
| No usable setup, this device holds its keys | Finish it, or K1 with the notice "didn't finish" | The same | The same |
| No usable setup, this device does not hold its keys | I1 | Delete the record, continue at row 9 | I1 |
| No answer or refused | U1 | K5 | K6 |

- "Holds its keys" means: all three private identity keys are here **and** belong to the identity on the server. The package compares them with a **fresh** answer from the server, never with cached data; without that answer the state is "no answer". It says nothing about whether this device is signed.
- **Finishing without a reset:** possible if this device holds its keys, so no new identity check is needed. Order: fresh answer, `crossSignDevice()` for this device, key storage and backup (rule below), then the success test under N1. The signing step is necessary: `resetCrossSigning` stores the private keys before it uploads this device's signature, and `bootstrapCrossSigning` does nothing more once the keys are stored. If the recovery key is still in memory, the package finishes with it. After a reload, K1 makes a new one. The notice is the one in K5.
- **Backup when finishing.** Look at the server again immediately before the call:

| Backup on the server now | Finish with |
|--------------------------|-------------|
| None, or an empty one (`count` 0) that this device has no key for | `setupNewKeyBackup: true` |
| One that this device holds the key for | `setupNewKeyBackup: false` |
| "Seen": still the old backup from the record | `setupNewKeyBackup: true`, but only if all "seen" conditions hold at this moment. If not, delete nothing and open N1 with the reason |
| Starting again: still the old backup from the record | `setupNewKeyBackup: true`. The person agreed to its loss on L2 |
| Any other | Delete nothing. N1 with the reason |

The rows for "seen" and starting again go before the second row. An empty backup without a key arises when the answer to its creation is lost. With `false` the SDK would skip its key without an error, and the change could never be finished.

- "Complete" means: all four secrets lie in the current key storage, **and** the identity they belong to is the one on the server, by a fresh answer. "This device ready" means: it holds its keys and is signed by its owner; if only the signature is missing, the package adds it and checks again. After an interrupted start again the old storage can still be there with a new identity. That is "no usable setup".
- The record is deleted when the person leaves K4, when K5 or K6 is resolved, when I1 opens, when K1, L2 or N1 has shown its notice, after any successful R2, with every wipe, and in the two cases above. K1 keeps the reason in memory, and K3 writes a new record.
- **While no recovery key works, sending stays off** (D-10), on every path. D1 says so. Reading still works.

---

### T1. Introduction

```
DayFlow Messenger                                      (x)
----------------------------------------------------------
Turn on messages

Write privately with people you know. Messages are locked
on your device. Only you and the people you write to can
read them. DayFlow can't.

One exception: if someone reports messages, the ones they
choose are sent to DayFlow as text.

What DayFlow can see:
- who your contacts are and which chats you share
- when you write, and how much
- your age group and the name you choose
- whom you block
- your internet address while you are connected

You will choose a name, give your age group and save a
recovery key. Have a safe place for the key ready.

Use a normal window. Private windows usually forget your
messages when you close them.

[[ Start setup ]]  [ Not now ]
```

| State | Moves on when | To |
|-------|---------------|----|
| Shown | Start setup | T2 |
| Shown | Not now, or close | Closed; nothing saved |

The list follows PRD §15.5. Phase 4 adds file sizes, Phase 6 calls. Browsers offer no reliable way to detect a private window, so the sentence about it is shown to everyone.

### T2. Name

```
Step 1 of 3
Choose the name people see

Your name for messages
[______________________________]
Up to 40 characters. It doesn't have to be your full name.
Leave out your address, phone number and school.

People see this name as soon as one of you invites the
other, even before you accept.

[[ Continue ]]  [ Back ]
```

The field starts empty. The DayFlow display name is never suggested, because it can come from the email address (P2 D-43). Checks follow `readMessagingName` in the relay.

| Problem | Text |
|---------|------|
| Empty | Enter a name. |
| Too long | Use 40 characters or fewer. |
| Contains @ | Leave out the @ sign. |
| Anything else, or refused by the relay (`MESSENGER_NAME_INVALID`) | This name has characters that can't be used. Try letters, numbers and spaces. |

| State | Moves on when | To |
|-------|---------------|----|
| Editing | Continue, name valid | T3 |
| Editing | Continue, name not valid | Error at the field |
| Editing | Back | T1; name kept until the dialog closes |

### T3. Age group

```
Step 2 of 3
Choose your age group

DayFlow uses this to decide how people can contact you.
We ask only for the group, never for your birthday. Other
people don't see your answer.

( ) Under 13
( ) 13 to 15
( ) 16 to 17
( ) 18 or older

Check your answer. It is hard to change later.

[[ Continue ]]  [ Back ]
```

Rules:
- Nothing is preselected. No answer has a note, colour or icon of its own.
- **The name comes first on purpose.** Name and age group are sent together, so every answer, "Under 13" included, is handled at the same point and in the same way. For "Under 13" the name is not sent, as the relay requires.
- Any answer that does not lead on goes to U1. The text never mentions age and never says which answer would work.
- The answer is never written to browser storage, logs or telemetry.

| Problem | Text |
|---------|------|
| Nothing chosen | Choose an age group to continue. |

| State | Moves on when | To |
|-------|---------------|----|
| Choosing | Continue | Sending; button reads "Saving…" |
| Sending | Saved, and messaging allowed | G1, then K1 |
| Sending | Name refused by the relay | T2 with the error |
| Sending | Any other refusal, not allowed, or no answer | U1 |

---

### K1. Save the recovery key

Used on three paths: first setup, a new key made on a working device (starts on N1), and starting again (starts on L2).

```
Step 3 of 3
Save your recovery key

This key opens your messages on a new device, or after you
sign out.

+--------------------------------------------------------+
| {EsT7}      {k2Pq}      {9aBc}      {dW4x}             |
| {....}      {....}      {....}      {....}             |
| {....}      {....}      {....}      {....}             |
+--------------------------------------------------------+
[ Download the key ]  [ Copy the key ]

/!\ If you lose this key and have no device with your
    messages, they are gone for good. Nobody can get them
    back, not even DayFlow.

Good places: a password manager, or paper kept at home.
Capital and small letters matter. DayFlow will never write
or call to ask for this key. It is not your sync recovery
code.

[[ I've saved the key ]]  [ Stop for now ]
```

- "Step 3 of 3" appears in first setup only. For N1 this line is added after the first paragraph: "This is your new key. The old one still works until you finish." It is left out if no recovery key works at the moment.
- After a setup that did not finish, a notice stands above the heading's first paragraph: "Your last setup didn't finish. The key you saved then doesn't work. Throw it away and save this one."
- With the Privacy Curtain on, the box shows `[ Show the key ]`.
- Download is recommended but not required: writing it down is fine.

| Event | Text (status region and under the buttons) |
|-------|------|
| Downloaded | Downloaded as dayflow-message-recovery-key.txt. Move it to a safe place. |
| Copied | Copied. Paste it into a safe place now. |
| Copying failed | Copying didn't work. Download the key or write it down. |

File content:

```
DayFlow message recovery key

{key}

This key opens your DayFlow messages on a new device.
Keep it private. DayFlow will never ask you for it.
Without this key and without a device that has your
messages, nobody can get them back.
```

| State | Moves on when | To |
|-------|---------------|----|
| Shown | I've saved the key | K2 |
| Shown | Stop for now, Escape, close | X1 |

### K2. Confirm the key

```
Check that you saved it

Look at the place where you saved your key. Type its last
two groups. That is the last 8 characters.

Last two groups
[____ ____]
Capital and small letters matter.

[[ Turn on messages ]]  [ Show the key again ]
```

The key is no longer visible here. Spaces are ignored. Capitalisation is checked, because a key written down without it would not work later. There is no limit on attempts. Field: `autocomplete="off"`, `autocapitalize="none"`, `spellcheck="false"`.

Primary button by path: setup "Turn on messages"; new key "Use the new key"; start again "Continue".

| Problem | Text |
|---------|------|
| Fewer or more than 8 characters | Type the last 8 characters of the key. |
| Only capitalisation differs | Almost. Check which letters are capitals. |
| Wrong | That doesn't match the end of your key. Check the place where you saved it, or show the key again. |

| State | Moves on when | To |
|-------|---------------|----|
| Typing | Matches; setup, new key, or finishing an interrupted path | K3 |
| Typing | Matches; starting again, or after I1 | P1 |
| Typing | Show the key again | K1, same key |
| Typing | Escape, close | X1 |

### X1. Stop before the key is confirmed

```
Stop setting up messages?

Messages stay off. The key you just saw will never work,
so throw away any copy. You get a new key next time.

[[ Keep going ]]  [ Stop for now ]
```

New-key path: heading "Keep your old key?", text "The new key will not be used, so throw away any copy. Your old key still works.", buttons `[[ Keep going ]]`, `[ Keep the old key ]`. After the notice "didn't finish": heading "Stop without a recovery key?", text "At the moment no recovery key works, so you can't send messages. If you lose this device, your messages are gone for good. Throw away any key you saved. You can make a new one later under Devices and recovery key.", buttons `[[ Keep going ]]`, `[ Stop for now ]`. Start-again path: heading "Stop starting again?", text "Nothing has been deleted. The key you just saw will never work, so throw away any copy.", buttons `[[ Stop, change nothing ]]`, `[ Keep going ]`.

| State | Moves on when | To |
|-------|---------------|----|
| Asked | Keep going | K1 or K2, as before |
| Asked | The other button, Escape | Closed; key discarded from memory |

### K3. Working

```
Turning on messages

[########--------]  Step 2 of 3: Saving your key safely

Keep this page open until this is done.
```

| Path | Heading | Steps |
|------|---------|-------|
| Setup | Turning on messages | Preparing this device · Saving your key safely · Checking |
| New key | Changing your recovery key | Preparing the new key · Saving it safely · Checking |
| Start again | Starting again | Checking that it's you · Removing the old messages · Saving your new key safely |

While this runs, the browser asks before the page is closed or reloaded (`beforeunload`).

| State | Moves on when | To |
|-------|---------------|----|
| Working | All checks pass | K4 |
| Working | New key, "seen" or "no backup": the conditions no longer hold just before the backup would be deleted or made | N1 with a notice; nothing is deleted |
| Working | Any interruption, on any path | Check the real state, then follow the table under "Which screen opens". Never straight to I1 |
| Working | Setup, no answer, page still open | U1. "Try again" checks first, then continues with the same key |
| Closed during work | Messenger opened again | Row 8 of the routing |

### K4. Done

```
(v) Messages are on

Keep your recovery key safe. You need it on every new
device and each time you sign in again.

Your messages are backed up while DayFlow Messenger is open
and online. If your sign-in ends before that, for example
after a long break, messages not backed up yet are lost.

Stay signed in on at least one device. While you are signed
out everywhere, new messages sent to you can't be read
later, not even with your key.

[[ Done ]]  [ Devices and recovery key ]
```

| Variant | Heading | First paragraph |
|---------|---------|-----------------|
| New key, lost | Your new key works | The old key no longer works. Your backed-up messages are all still there. |
| New key, seen | Your new key works | The old key no longer works. Your backup is being made again. **Keep DayFlow Messenger open and online until it is done.** Until then, this device has the only full copy. Below: the backup state, as on D1 |
| New key, no backup before | Your new key works | A new backup is being made from this device. Keep DayFlow Messenger open until it is done. Below: the backup state, as on D1 |
| Start again | You have started again | Your new key works from now on. The old key no longer does. Your contacts see that your messages were set up again. |

The variant follows what was really done, not what was chosen: if "I lost my key" was finished with a new backup, the third one appears.

The other two paragraphs appear for setup and start again. **Start again also tries to rescue** an old local store, if one is still here (section 9, row 13). K4 opens only after that attempt. If something can't be saved, K4 adds the sentence from R3: "Some messages that were only on this device couldn't be saved." The old store is deleted only when the person leaves K4. If the attempt was interrupted, store and record stay, and the next opening continues. If the browser refuses to keep data, add a notice: "This browser may clear your messages when space runs low. Your recovery key brings back only those that were backed up."

The result record is deleted when the person chooses a button or closes this screen. Until Phase 4, "Done" closes the dialog, and the next opening shows D1.

### K5. New key not certain

```
We couldn't confirm the new key

Keep both the old key and the new one until you see "Your
new key works". Stay signed in on this device. It still has
its messages.

[[ Check again ]]  [ Close ]
```

| State | Moves on when | To |
|-------|---------------|----|
| Unclear | Check: new key works (test under N1) | K4 |
| Unclear | Check: old setup unchanged | K1 with a new key and the notice "The change didn't go through. Your old key still works. Throw away the new one you saved." |
| Unclear | Check: change half done, new key still in memory | The package completes it from this device with the reason in the record and the backup rule under "Which screen opens", then checks again |
| Unclear | Check: change half done, page was reloaded | K1 with a new key, the reason from the record, and the notice "The change didn't finish. The keys you saved before don't work any more. Throw them away and save this one." |
| Unclear | "Seen" or "no backup": the conditions of N1, checked again immediately before any backup is deleted or made, no longer hold | The backup stays. N1 with the notice "The change didn't finish. Your backup was kept. The keys you saved before don't work any more. Throw them away." and the reason beside the path |
| Unclear | Check: a complete setup exists, but this device can't use it, or this device no longer holds its keys | Record deleted, continue at routing row 9 |
| Unclear | No answer or refused | Stays; "Still no answer. Keep both keys and try again later." |

### K6. Starting again not certain

```
We don't know yet if starting again worked

Your earlier messages may already be gone. Keep the new key
you saved. If you find your old key, keep that too.

[[ Check again ]]  [ Close ]
```

| State | Moves on when | To |
|-------|---------------|----|
| Unclear | Check: complete | K4 |
| Unclear | Check: nothing changed | L2 with the notice "Starting again didn't go through. Nothing was deleted. Throw away the new key you saved." |
| Unclear | Check: old setup gone, new one not usable, this device holds its keys | Finished with the key in memory, or K1 with the notice "didn't finish" from K5 |
| Unclear | The same, but this device doesn't hold the keys | I1 |
| Unclear | Check: a complete setup exists, but this device can't use it | Record deleted, continue at routing row 9 |
| Unclear | No answer or refused | Stays; "Still no answer. Try again later." |

K6 returns at each opening until it is resolved. U1 is never shown in its place.

### I1. Interrupted setup (D-14)

```
Setup didn't finish

Setting up your messages was interrupted, so there is
nothing here to open. To set up messages, you need a new
recovery key, and DayFlow checks that it's you.

If you saved a key last time, it will not work.

[[ Set up again ]]  [ Not now ]
```

Leads to K1, K2, P1, K3. Shown only after a fresh check has found keys on the server **and** certainly no usable recovery setup. If the check is uncertain, the table under "Which screen opens" applies.

---

### R1. Enter the recovery key

```
Enter your recovery key

{reason}

Recovery key
[_____________________________________________]
[_____________________________________________]
12 groups of 4 characters. Capital and small letters
matter. Spaces don't.

[[ Open my messages ]]  [ Use another device ]
[ I don't have my key ]
```

"Use another device" appears only if another confirmed messaging device exists. The key is not hidden while typing, because 48 characters cannot be checked blind.

| Reason | Text |
|--------|------|
| New device, or signed in again | This device doesn't have your messages yet. Your recovery key brings back those that were backed up. |
| Browser cleared its data | This browser cleared its copy of your messages. Your recovery key brings back those that were backed up. |
| The relay gave this device a new messaging session (device mismatch) | DayFlow had to connect this device to your messages again. Your recovery key brings back those that were backed up. |
| Set up again elsewhere (routing row 13) | Your messages were set up again on another device. Your old key no longer works, so enter the **new** one from there. Your recovery key brings back those that were backed up. |

The mismatch text is the same for every cause and never names one. An expired sign-in has no text of its own here: the note names no account, so the next person to sign in could be somebody else. G4 explains it before the sign-in.

| Problem | Text |
|---------|------|
| Not 48 characters | This key has {n} characters. A full key has 48. |
| Typing error found | There is a typing error in this key. Check capital and small letters. |
| Valid, but wrong key | This key doesn't open these messages. If you made a newer key, use that one. |
| Looks like the sync code (30 characters in groups of 5) | This looks like your sync recovery code. Messages have their own key with 12 groups of 4 characters. |
| No answer or refused | DayFlow couldn't check the key right now. Try again in a moment. |

| State | Moves on when | To |
|-------|---------------|----|
| Typing | Open my messages, key works | R2 |
| Typing | Key does not work | Error; key stays in the field |
| Typing | Use another device | E1 for own device |
| Typing | I don't have my key | L1 |
| Typing | Escape or close button | Closed; key removed from memory; R1 next time |
| Typing | Click outside | Closes only while the field is empty |

### R2. Restoring

```
Getting your messages back

[##########------]  About {60}% done

You can close this window. Keep DayFlow open.
```

| State | Moves on when | To |
|-------|---------------|----|
| Restoring | Everything restored | R3; an open result record is deleted |
| Restoring | Part could not be opened | R3, partial |
| Restoring | Connection lost | "Paused. DayFlow continues when it can reach the server." with `[ Try again ]`. What was restored stays |

### R3. Restored

```
(v) Your messages are back

Messages sent while you were signed out everywhere can't be
shown.

[[ Done ]]  [ Devices and recovery key ]
```

Partial: heading with `circle-help`, "Most of your messages are back". Text: "Some older messages couldn't be opened. They may have been sent while you were signed out everywhere, or before their backup was finished." No number is shown, because the package counts keys, not messages.

If messages from an older local copy could not be rescued (section 9, row 13), add: "Some messages that were only on this device couldn't be saved." The same words for every cause. The old store is deleted only when the person leaves R3.

---

### L1. No recovery key

```
Look for your key first

- Search your password manager for "DayFlow".
- Search your files for dayflow-message-recovery-key.
- Look where you keep important papers.

Do you have a device that still shows your messages? Then
you don't have to start again. Open DayFlow Messenger there and
choose "Devices and recovery key", then "Make a new
recovery key".

{list of messaging devices: name, last used}

[[ Enter my key ]]  [ Use one of these devices ]
[ I have no key and no device ]
```

The device part comes first if there is another messaging device (D-11). Without one, the paragraph stays, the list and the second button are left out. From routing row 12, the first three hints and "Enter my key" are left out, because no key works any more.

| State | Moves on when | To |
|-------|---------------|----|
| Shown | Enter my key | R1 |
| Shown | Use one of these devices | E1 for own device |
| Shown | I have no key and no device | L2 |

### L2. Start again

```
Start again without your old messages?

+--------------------------------------------------------+
| /!\ Your earlier messages are gone for good. Nobody    |
|     can get them back, not even DayFlow.               |
+--------------------------------------------------------+

- People you wrote to keep their copies.
- Your contacts stay. They see that your messages were set
  up again.
- DayFlow emails you and tells your other devices.
- You get a new recovery key.

Nothing is deleted until the last step. For that step you
need {your passkey | your authenticator app | a code sent
to your email}.

[[ Keep looking for my key ]]  [! Continue without them !]
```

| State | Moves on when | To |
|-------|---------------|----|
| Asked | Keep looking for my key | L1 |
| Asked, after A2 | Go back (replaces "Keep looking for my key") | A2 |
| Asked | Continue without them, relay names a method | K1, K2, then P1 |
| Asked | Continue without them, relay names none | P2, before any new key is made |
| Asked | Close | Closed; nothing changed |

**If an old local store is still here** (section 9, row 13), the rescue may bring some messages back, so "gone for good" would be too certain. The red box then uses the text from A2: "Your earlier messages may be gone for good. This device still has a copy, but we can't promise that it stays." P1 says: "After this step, your earlier messages may be gone for good."

**Why the new key comes before the identity check:** the permission lasts 10 minutes and works once (D-03). If the key were saved after it, people would have to hurry. In this order the limit is never noticeable, and nothing is deleted until the new key is safe.

### P1. Confirm it's you

```
Confirm that it's you

{method}

After this step, your earlier messages are gone for good.

[[ Stop, change nothing ]]  [! {Confirm} and start again !]
```

**After I1** nothing can be lost, so the warning line is left out, there is one primary button and it comes first: `[[ Confirm and set up again ]]  [ Not now ]`.

The relay names one method: the strongest one the account has (D-13). The screen offers no choice between methods. For a passkey and for an authenticator app there is one more button, `[ I can't use this any more ]`, which leads to P2.

| Method | Text and field | Button |
|--------|----------------|--------|
| Passkey | Use your passkey. Being signed in is not enough for this step. | Use passkey and start again |
| Authenticator app | Enter the current 6-digit code from your authenticator app, or one of its recovery codes. Field: "Code" | Start again |
| Email | We sent a 6-digit code to {masked address}. Field: "Code from the email". Extra button: "Send a new code" | Start again |

| Problem | Text |
|---------|------|
| Passkey cancelled or failed | The passkey check didn't finish. Nothing was changed. |
| Wrong code, app | That code didn't work. Enter the one your app shows now. |
| Wrong code, email | That code didn't work or is too old. Send a new code. |
| Refused, limit reached or no answer | DayFlow can't start again right now. Nothing was changed. Try again later. |

| State | Moves on when | To |
|-------|---------------|----|
| Asked | Identity confirmed | K3 at once |
| Asked | Relay offers no method, or "I can't use this any more" | P2 |
| Asked | Stop, Escape, close | Closed. Notice on the next screen shown: "Nothing was changed. Throw away the new key you just saved." |

### P2. No way to confirm

```
You can't start again yet

DayFlow has to be sure that it's you, and this account has
no safe way to check that. Nothing was changed.

If you find your recovery key, it still works.

[[ Enter my key ]]  [ Close ]
```

After I1 and after A2, the last paragraph and "Enter my key" are left out, because no key the person has would work. After A2 the buttons are `[[ Go back ]]` (to A2) and `[ Close ]`. The text does not suggest adding a passkey now: someone with a stolen session could do the same.

**If the method is lost**, the first paragraph reads: "DayFlow can only accept {your passkey | your authenticator app} for this step. Without it, you can't start again at the moment. Nothing was changed." For a passkey, add: "Some passkeys are saved in your Google, Apple or password manager account. Sign in there on this device and try again." If a new key was already saved: "Throw away the new key you just saved." This is the strict reading of D-13 and stays until the product owner decides (section 10, row 1).

---

### D1. Devices and recovery key

```
Devices and recovery key

Your devices
+--------------------------------------------------------+
| [monitor] Firefox on Linux · This device               |
|           (shield) Confirmed                           |
+--------------------------------------------------------+
| [phone]   Chrome on Android · Last used 22 Dec         |
|           (shield) Confirmed               [ Sign out ]|
+--------------------------------------------------------+
| [monitor] Edge on Windows · Last used today            |
|           /!\ Not confirmed                 [ Check ]  |
+--------------------------------------------------------+

Backup
{backup state}

Recovery key
Lost the key, or did someone see it? Make a new one here.
[ Make a new recovery key ]
{reason, if it is not possible right now}
{button that belongs to the reason}

[[ Done ]]
```

Accessible button names include the device: "Sign out Chrome on Android", "Check Edge on Windows".

| Part | State | Text |
|------|-------|------|
| Devices | Only this one | Your messages are only on this device. Make sure you know where your recovery key is. |
| Devices | Names not available | We couldn't load your devices. `[ Try again ]` The last known list stays visible |
| Backup | Complete | Everything on this device is backed up. |
| Backup | Running | Backing up. Keep DayFlow Messenger open until this is done. |
| Backup | Paused | Backup is paused. It continues when DayFlow can reach the server. |
| Backup | None on the server | Your messages aren't backed up. Make a new recovery key to start a backup. |
| This device | Not signed by its owner yet, signing got no answer | /!\ Not confirmed. DayFlow confirms this device when it can reach the server. No "Check" button; sending stays off |

| Recovery key | Key storage on the server is incomplete, this device can repair it | Your recovery key doesn't work any more. You can't send messages until you make a new one. |

| State | Moves on when | To |
|-------|---------------|----|
| Shown | Check | D2 |
| Shown | Sign out (other device) | D3 |
| Shown | Make a new recovery key, possible | N1. Without a backup on the server: K1 directly |
| Shown | Make a new recovery key, not possible | Stays; the reason is read out |
| Shown | Done | Closed |

### N1. Why a new key

```
Why do you need a new key?

[ I lost my key ]
  Your backed-up messages stay as they are.

[ Someone may have seen my key ]
  Your backup is replaced by a new one from this device.
  Until the new one is done, this device has the only full
  copy. Keep it on, and keep DayFlow Messenger open.
  {reason, if it is not possible right now}

[ Go back ]
```

No primary button: only the person knows the answer. Neither path is destructive if its conditions hold.

| | I lost my key | Someone may have seen it |
|---|---|---|
| SDK call (45.4.0) | `bootstrapSecretStorage` with `setupNewSecretStorage: true`, `setupNewKeyBackup: false` | The same with `setupNewKeyBackup: true` |
| Effect | The server backup stays. Its existing backup key is stored under the new recovery key | **All server backups are deleted**, then a new one is made with a new backup key and filled from this device |
| Allowed only if | This device is signed by its owner (the package signs it first if needed); `getCrossSigningStatus().privateKeysCachedLocally` is true for `masterKey`, `selfSigningKey` **and** `userSigningKey`, compared with a fresh answer; it holds the backup key and that key matches the server backup; the relay answers | All of these, **and** everything in the old backup was restored here, **and** this device's backup is complete. Checked when N1 opens **and again immediately before the backup is deleted** |
| Why | Anything missing is skipped by the SDK **without an error**: the identity keys if one of the three is not here, the backup key if it doesn't match. "Confirmed" does not prove that the keys are here | Anything missing on this device would be gone for good |

**Success counts only if** all three hold: `isSecretStorageReady()` is true; the new recovery key really opens all four secrets, the three identity keys and the backup key; **and this device is signed by its owner**, that is, `getDeviceVerificationStatus()` for this device gives `signedByOwner` and `crossSigningVerified` after a fresh key query. `isSecretStorageReady()` alone is not enough: it checks only which key a secret was locked with, and leaves out the backup key while no backup is active. K4 appears only after this test. The same test applies to every path: setup, both new-key paths, starting again, and finishing any of them.

**If the server has no backup at all,** for example after an interruption, there is nothing there to lose, and the question makes no sense. N1 is skipped: D1 leads straight to K1, with the reason "no backup" in the record. This needs only the signed device, its three identity keys and an answer from the relay, and uses `setupNewKeyBackup: true`. **Check again immediately before the call.** If a backup exists by then, for example from another device, nothing is deleted and N1 opens with the question.

**Notice when a path was stopped by the last check:** above the question. If nothing was changed yet: "Nothing was changed. Throw away the new key you just saved." If the change was half done: the notice from K5. The person can wait for the condition, or choose "I lost my key" to get a working key first.

"Everything restored" means: every entry of the backup was either brought back or cannot be opened by anyone with the right key.

Unavailable buttons use `aria-disabled`, stay focusable and are linked to the reason with `aria-describedby`. If the first path is not possible, neither is the second; the reason is then already shown on D1.

| Reason | Text | Button beside it |
|--------|------|------------------|
| Device not confirmed | Confirm this device first. | `[ Enter my recovery key ]` |
| Identity keys missing, or no matching backup key | This device can't change your recovery key yet. | `[ Enter my recovery key ]` |
| Offline or no answer | You can do this when DayFlow can reach the server. | - |
| Not everything restored | This device doesn't have all your messages yet. | `[ Continue getting messages back ]` |
| Backup not complete | Wait until your backup is done. | - |

If no recovery key works at the moment, "Enter my recovery key" would be a dead end. The button is then `[ Use another device ]` and opens L1 as from routing row 12.

"Enter my recovery key" opens R1, and "I don't have my key" there leads to L1. "Continue getting messages back" opens R2.

**On K1 after "Someone may have seen my key"**, add: "If that person may also have been in your account, a new key is not enough. Sign out devices you don't know under Account & devices, then start again." The reason: whoever had both could have copied the keys that prove the person's identity, and a new recovery key does not change those.

| State | Moves on when | To |
|-------|---------------|----|
| Asked | Either answer, possible | K1, K2, K3 |
| Asked | Enter my recovery key | R1; closing it returns to D1 |
| Asked | Continue getting messages back | R2, R3, then D1 |
| Asked | Go back, Escape, close | D1 |

### D2. Unconfirmed device

```
Is this device yours?

{Edge on Windows}, last used {today at 14:10}

This device was let into DayFlow, but it is not confirmed
for messages. Those are two steps: approving lets a device
into DayFlow, confirming lets it read your messages.

Until you confirm it, it can't read what people send you.
Your contacts can see that you have an unconfirmed device.

If it is yours, enter your recovery key on it, or compare
emoji now.

[[ It's mine, compare emoji ]]  [ It's not mine ]
[ Decide later ]
```

"It's not mine" leads to D3, "compare emoji" to E1.

### D3. Sign out another device

```
Sign out {Edge on Windows}?

It leaves DayFlow at once, not only messages. Its copy of
your messages is deleted the next time DayFlow opens there
with a connection. Messages it has not backed up are lost.

[[ Keep it signed in ]]  [! Sign it out !]
```

If the person came from "It's not mine", the text above gets one more paragraph: "Then open Account & devices and remove any passkey you don't know." After success, D1 shows "{Device} is signed out." On failure: "That didn't work. {Device} is still signed in. Try again."

**"Revoke" in `AccountSecurityDialog` asks the same question** before `revokeDevice()`, for devices that have messages according to the relay (section 9, row 1). If the relay cannot say so, it asks too. Devices without messages, and everyone while the messenger is off, see today's behaviour. The question opens above the dialog, which stays open; afterwards focus returns to "Revoke", or to the "Devices" heading if the row is gone. "Sign out device" for this device gets O1 instead.

---

### E1 to E5. Emoji comparison

Same screens for an own device and for a contact. `{other}` is the device name or the contact's name.

```
E1  Compare emoji with {other}

    Both screens will show 7 small pictures.

    Own device: Open DayFlow Messenger on {other} now. The
                same 7 mean that you are confirming that
                device and no other.
    Contact:    Do this in person or on a call where you
                know the voice. The same 7 mean that nobody
                is secretly between you. Don't send the
                pictures in a message.

    [[ Start comparing ]]  [ Not now ]

E2  Waiting for {other}

    Open DayFlow Messenger there and choose "Compare".

    [ Stop comparing ]

E3  Do both screens show the same?

    +------+ +------+ +------+ +------+
    | {pic}| | {pic}| | {pic}| | {pic}|
    | Dog  | | Key  | | Tree | | Moon |
    +------+ +------+ +------+ +------+
    +------+ +------+ +------+
    | {pic}| | {pic}| | {pic}|
    | Hat  | | Fish | | Bell |
    +------+ +------+ +------+

    Check all 7, in this order. The pictures can look a
    little different. The names must be the same.

    [ They are the same ]  [ They are different ]

E4  (v) {other} is confirmed

    [[ Done ]]

E5  /!\ {other} is not confirmed

    The pictures were different. Someone may be trying to
    read along, or you compared with the wrong screen.

    Try once more. If they differ again:
    Own device: sign that device out.
    Contact:    don't send anything private.

    [[ Compare again ]]  [ Close ]
```

- **E3 has no primary button**, so that nobody confirms out of habit. Both buttons have the same size and style.
- After "They are the same", both buttons are replaced by "Waiting for the other side to answer." and `[ Stop comparing ]`, until both have confirmed. Focus moves to the waiting text.
- On the receiving side: heading "{other} wants to compare emoji", text "Only continue if you started this or expect it.", buttons `[[ Compare ]]`, `[ Not now ]`. It appears only while the messenger is open, because nothing is loaded before that.
- These emoji carry information and come from the standard. The rule against decorative emoji in `DESIGN.md` is not affected.
- The SDK supplies English names only. Translations are needed before other languages are offered.

| State | Moves on when | To |
|-------|---------------|----|
| E1 | Start comparing | E2 |
| E2 | Other side accepts | E3 |
| E2, E3 | Stop comparing, stopped on the other side, no answer, about 10 minutes, connection lost | "The comparison ended. Nothing was confirmed." with `[[ Compare again ]]`, `[ Close ]` |
| E3 | Both say same | E4. On a new own device then R2 |
| E3 | One says different | E5 on both sides |

---

### C1. A confirmed contact changed (D-12)

Opens before the next message to someone who had been compared. The message has not been sent and stays in its field.

```
Check that it's really {Maria}

You compared emoji with {Maria} before. Since then, their
messages have been set up again.

That happens when someone loses their devices and their
recovery key. It can also mean that someone else is using
the account.

Ask {Maria} in person or on a call. Don't ask in this chat.

[[ Don't send yet ]]  [ Compare emoji with {Maria} ]
[ Send without checking ]
```

| State | Moves on when | To |
|-------|---------------|----|
| Asked | Don't send yet, Escape, close | Back; message unsent. Asked again next time |
| Asked | Compare emoji | E1 for a contact. After E4 the message can be sent |
| Asked | Send without checking | Sent. The contact is no longer shown as confirmed. Not asked again until the next change |

### C2. Notices about a contact (`TrustNotice`)

| Case | Text |
|------|------|
| Unconfirmed device (D-20) | {Maria} has a device that isn't confirmed. It can't read your messages. `[ What does this mean? ]` |
| Explanation | {Maria} can confirm it by entering their recovery key on that device. You don't need to do anything. |
| Arrived without protection (D-19) | Something arrived here without protection, so DayFlow doesn't show it as a message. Don't rely on it. |
| Changed, never compared | {Maria}'s messages were set up again on {date}. |

**Where they appear in Phase 3:** on E1 for a contact. Phase 4 places C1 and C2 in the conversation. Until then they are tested with prepared states.

---

### A1. Started again on another device

**Notice in the workspace first (D-13).** Every other signed-in device that was **approved before the mark** (`approvedAt` of the DayFlow device) shows `StartedAgainNotice` above the board as soon as the app reads the relay's mark. It does not load the messenger package.

```
/!\ Your messages were started again on {24 December at
    14:10}. Was that you?        [ Check now ]  [ Later ]
```

`role="status"`, no focus change, no timer. "Later" hides it until DayFlow is next opened. "Check now" opens the messenger dialog at A1. Never shown on the device that started again, on devices approved later, or while the messenger is off.

```
Your messages were started again

On {24 December at 14:10}, someone passed the identity
check on your account and started your messages again. Your
old recovery key no longer works.

{Only if this browser holds keys from the earlier setup:}
This device still has its copy of your earlier messages.
Nothing is deleted while you decide.

Was that you?

[[ No, protect my account ]]  [ Yes, that was me ]
```

A1 returns at each opening until one of the two is chosen. Whether this browser holds such keys is checked without the messenger package: the stored IDs **and** the crypto database must both exist. If that is uncertain, the paragraph is left out. "Nothing is deleted" must be literally true: the package deletes nothing because of the mark.

**"Yes"** leads to R1, reason "set up again". If this browser holds keys from the earlier setup, R1 shows this line above its buttons: "Stay signed in here. This device may be the only one that still has your earlier messages." Whether they remain after the new key is entered is **not tested** (section 9, row 11). If the test shows that they are lost, A1 must say so before "Yes".

**"No"** leads to A2:

```
Protect your account now

1. Sign out every device you don't know. {Only if this
   browser holds keys from the earlier setup: Stay signed in
   on this one, because it still has your messages.}
2. Remove every passkey you don't know.
3. Tell your contacts in another way that messages from you
   may not be from you.
4. Come back here and start again. You get a new recovery
   key that only you have.

Starting again did not show the other person your earlier
messages.

[[ Open Account & devices ]]  [ Start again ]
[ It was me after all ]
```

| State | Moves on when | To |
|-------|---------------|----|
| A1 | No | A2 |
| A1 | Yes | R1 |
| A2 | Open Account & devices | That dialog; A2 at the next opening |
| A2 | Start again | L2, K1, K2, P1, K3, K4 |
| A2 | It was me after all | R1 |
| A2 | Escape, close | Closed; A2 at the next opening |

This is the way back to messaging: the person cannot know the other key, so R1 would be a dead end. On L2 after A2, "Go back" replaces "Keep looking for my key". If this browser holds keys from the earlier setup, the red box reads: "Your earlier messages may be gone for good. This device still has a copy, but we can't promise that it stays." The second button reads "Continue and start again".

**Email**, through the existing `sendSecurityAlert`:
- Subject: `DayFlow security notice: your messages were started again`
- Text: "On {date and time}, your DayFlow messages were started again after an identity check. Your old recovery key no longer works. If this was you, there is nothing to do. If it wasn't, open DayFlow Messenger on a device where you are still signed in and choose "No, protect my account"." The existing line about Account & Devices follows.

The security log gets the label "Started messages again" in `AUDIT_LABELS`.

---

### O1. Signing out of DayFlow

Appears before every sign-out while messages are on in this browser, and before anything is sent or deleted.

```
Backup unfinished, unknown or still being checked:

Your messages aren't fully backed up

+--------------------------------------------------------+
| /!\ If you sign out now, you may lose some messages    |
|     for good. Nobody can get them back.                |
+--------------------------------------------------------+

{Checking your backup… | Backing up… | We can't reach your
backup right now.}
Stay online until this is done. You need your recovery key
when you sign in again.

[[ Stay signed in ]]  [! Sign out and lose them !]


Backup complete:

Do you have your recovery key?

Signing out deletes the messages on this device. You need
your recovery key to open them again.

{Only if no other device has messages:}
No other device has your messages. Without the key they are
gone for good.

[[ Stay signed in ]]  [ Make a new recovery key ]
[ I have my key, sign out ]
```

**An old local store that has not been rescued yet counts as "backup unfinished"** (section 9, row 13), also when the backup of the present store is complete. The first version then says in place of the backup state: "Some messages on this device aren't backed up yet. To back them up, open DayFlow Messenger and enter your recovery key." The sentence "Stay online until this is done." is left out. O1 asks even if the present store is empty.

**O1 loads the messenger package** if it is not running, fetches what is waiting and finishes the backup. Otherwise "complete" could be false: keys for messages that arrived while the messenger was closed still wait on the server and are lost at sign-out. Until that has worked, the first version stays.

**When the backup finishes,** nothing moves: heading, buttons and focus stay. Below the buttons appears "(v) Your backup is done. `[ Continue ]`", announced through the status region as "Your backup is done. You can continue." "Continue" opens the second version with focus on its heading.

**Together with other dialogs:** O1 is mounted at workspace level, not inside `AccountSecurityDialog`. Otherwise Escape in O1 would also reach the outer dialog through React and close both. "Account & devices" stays open underneath.

| State | Moves on when | To |
|-------|---------------|----|
| Either | Stay signed in, Escape, close | Back; nothing changed. Focus on the button that started it. From the command palette: where focus was before the palette |
| Either | Click outside | Ignored |
| Second | Make a new recovery key | O1 and "Account & devices" close; messenger opens at K1, path "I lost my key". If that is not possible, the button is unavailable with the reason from N1 |
| Either | Sign out | The order below; button "Signing out…" |
| Either | Sign-out failed | "We couldn't sign you out. Nothing was deleted. Try again." |
| Either | Signed out, deletion failed | "You're signed out, but this browser still has a copy of your messages. Close all other DayFlow tabs, then try again." `[[ Try again ]]` |
| Either | Done | All dialogs close; login page, focus on its heading |

**Order for "Sign out"**

| Step | What happens | If it fails or the page closes here |
|------|--------------|-------------------------------------|
| 1 | The person chooses in O1 | Nothing changed |
| 2 | Store a mark "sign-out started". The messenger stops sending, but deletes nothing | At the next start: still signed in, remove the mark and carry on. **A 401 from the sign-in refresh,** continue at step 4. Any other answer or none: keep the mark, delete nothing, check again later |
| 3 | `POST /v1/auth/logout` through `signOut()` | Refused, and the refresh shows a live sign-in: remove the mark, messenger continues. **Messages still readable.** If no answer came, keep the mark and ask the sign-in refresh. If the sign-out had worked, it answers 401; then step 4 follows and the login page opens |
| 4 | Only after success: the owning tab stops the client and deletes the crypto databases, any old store, the wrapped key, the stored IDs, the result record and the note "messages were on here" | Retry at the next start, before anything else. The person sees the text above |
| 5 | Remove the mark, go to the login page | Mark is handled at the next start |

**No `DELETE /v1/messenger/session` before step 3.** This differs from research Pattern 2. The logout route already ends the messenger session of this device. If the extra call came first and the logout then failed, the person would still be signed in to DayFlow, but the relay would answer the next resume with `MESSENGER_DEVICE_MISMATCH`. The person would need the recovery key although they never signed out.

**Order for "Sign out device" (this device):** O1, mark, `revokeDevice()`, then deletion as in step 4, then `signOut()`. The point of no return is `revokeDevice()`: if it fails, nothing is deleted; once it has worked, the messenger session is over, so local data is deleted even if `signOut()` fails afterwards.

**"Delete account" asks the same question** before `scheduleAccountDeletion()`. Scheduling removes the messenger session of every device at once (trigger `messenger_on_account_closed`), and cancelling does not bring it back.

```
Backup unfinished, unknown or still being checked:

Your messages aren't fully backed up

+--------------------------------------------------------+
| /!\ If you delete your account now, you may lose some  |
|     messages for good, even if you cancel later.       |
|     Nobody can get them back.                          |
+--------------------------------------------------------+

{backup state, as above}

[[ Keep my account ]]  [! Delete account !]


Backup complete:

Do you have your recovery key?

Messages are off as soon as you choose "Delete account".
You can cancel for 30 days. After cancelling, you need your
recovery key to open your messages.

[[ Keep my account ]]  [ Make a new recovery key ]
[! Delete account !]
```

**An old store that has not been rescued** counts as unfinished here too, with the same text as above.

**In both versions,** if the relay says that other devices have messages, or can't say, add above the buttons: "Your other devices may have messages that aren't backed up yet. Those may be lost too. Open DayFlow Messenger on each of them first and wait until the backup is done." This browser can't see the backup state of other devices, so the text never says that they are complete.

If scheduling fails: "We couldn't schedule the deletion. Nothing was changed. Try again." If it works, the messenger stops, but the local data is **not** deleted yet (section 9, row 13). The person stays signed in, "Account & devices" stays open, and focus goes to "Cancel deletion".

**All five sign-out places need this question:** the command palette action `auth:sign-out`, "Sign out" and "Sign out device" in `AccountSecurityDialog`, and both `signOut()` buttons in `AuthShowcase`. When a sign-in expires or the device is signed out from elsewhere, no question is possible. K4 warns about that beforehand, and G4 explains it afterwards.

---

## 6. Loading, offline, unavailable

### U1. The one screen for refusals and outages

```
Messages aren't available right now

This can be a temporary problem, or messages may not be
available for this account. Nothing was deleted.

You can try again later.

[[ Try again ]]  [ Close ]
```

Used for: 403 `MESSENGER_NOT_AVAILABLE`, 403 `MESSENGER_AGE_BAND_REFUSED`, a saved profile that is not allowed or under review, 429, 503, any unknown error, and no answer while the browser says it is online. **Not** used while a new key or starting again is unresolved (K5, K6).

- Text, layout, buttons and announcement are **identical** in all these cases. No code, and no extra waiting time from `retryAfterSeconds`.
- "Try again" repeats the same request with the same answers. It never leads back to the age question.
- After closing, unsaved answers are forgotten. If nothing was saved, the next opening starts at T1.
- A block has no screen in this phase. Phase 4 uses for a single message: "Not sent. Try again later." It never says or hints that someone blocked the person.

| State | Moves on when | To |
|-------|---------------|----|
| Shown | Try again | Button "Trying…" for at least 1 second, then the next screen or U1. The status region then says "Still not available." |
| Shown | Close | Closed |

### General states

| ID | When | Heading | Text | Buttons | Ends when |
|----|------|---------|------|---------|-----------|
| G1 | The package is loading | Getting messages ready | `StepProgress`: Downloading · Opening · Connecting. "The first time, about 2 MB are downloaded." After 10 seconds: "Still working. This can take a minute on a slow connection." | Close | Next screen; U1 if it fails |
| G2 | The browser says it is offline | You're offline | Messages open when you're connected again. Nothing was deleted. | Close | Continues by itself when online |
| G3 | The browser cannot run it safely | This browser can't open messages | Messages need a newer browser. Update it, or use a current version of Chrome, Edge, Firefox or Safari. The rest of DayFlow works as usual. | Close | - |
| G4 | Sign-in expired or ended from elsewhere, and the note exists | Sign in to use messages | The sign-in on this browser has ended, so messages stored here were deleted. After signing in, a recovery key brings back messages that were backed up. | `[[ Sign in ]]`, Close | Sign-in, then the routing from row 3 |
| G5 | Another tab has the messenger | Messages are open in another tab | Use that tab. If you close it, messages open here. | Close | Continues by itself when the tab is free |
| G6 | Deletion scheduled | Your account is set to be deleted | Messages are off until you cancel the deletion in Account & devices. After that you will need your recovery key. | `[[ Open Account & devices ]]`, Close | Deletion cancelled |

- G1: the package download reports no byte count, so progress shows steps, never an invented percentage.
- G2 appears only if nothing is loaded. On D1 and later screens the last content stays, with the line "You're offline. This shows what was here last."
- G4 names nobody and never says "your messages", because the next person at a shared computer may read it. It never appears after a chosen sign-out.
- G4 appears only after the local data was really deleted; if that is still due, it is done first. It never appears because of a 503 or a network failure (D-06).

---

## 7. Copywriting contract, short form

| Element | Text |
|---------|------|
| Main action | Turn on messages |
| Empty state | "Your messages are only on this device. Make sure you know where your recovery key is." |
| Error state | "Messages aren't available right now. This can be a temporary problem, or messages may not be available for this account.", with Try again |
| Start again | "Your earlier messages are gone for good. Nobody can get them back, not even DayFlow." Safe button first |
| Sign out, unfinished backup | "If you sign out now, you may lose some messages for good. Nobody can get them back." Safe button first |
| Sign out another device | "Messages it has not backed up are lost." Safe button first |

**Terms, always the same**

| Use | Not |
|-----|-----|
| recovery key | recovery code, passphrase, security key |
| confirmed, not confirmed (may read messages) | verified, trusted, signed |
| approved (may use DayFlow, existing term) | confirmed, when only DayFlow access is meant |
| start again | reset, identity reset |
| compare emoji | verify, SAS |
| messages were set up again | identity changed, new keys |
| device | session, client |

DayFlow already has a *sync recovery code* and *authenticator recovery codes*. The full term "recovery key" stays reserved for messages.

PRD §19.2 asks for a 7th-grade reading level in safety text. The texts were written for that, but not measured. The repository has no readability check yet.

---

## 8. Registry safety

| Registry | Blocks used | Safety gate |
|----------|-------------|-------------|
| none | none | not applicable |

---

## 9. What the planner must provide

| # | Need | Why |
|---|------|-----|
| 1 | A relay answer that links the person's messaging devices to their DayFlow device names and says which devices have messages | D1, D2, D3, L1, "Revoke". Matrix IDs are random, and no route returns this today |
| 2 | Fresh identity check with one method named by the relay | P1. Does not exist. A factor added during the present session should not count; otherwise a stolen session is enough |
| 3 | Order for starting again: confirm the new key, check identity, then reset and save the key without a pause | L2. Differs from Pattern 5 in the research and is **untested**. The SDK deletes the old key storage during the reset, so the prepared key must be saved right after it. Test an interruption after each step; the outcome must match the table under "Which screen opens" |
| 4 | A mark in the relay that messages were started again: time, which device did it, and each device's answer. Readable without the messenger package. **The relay writes the mark and the audit entry and sends the email when the permission is used,** not when the browser reports success | `StartedAgainNotice`, A1, A2, email. A browser that is closed or controlled by someone else could otherwise keep the warning from being sent. Open: if Synapse certainly refuses after the permission was used, "were started again" would be untrue. Recommendation: the audit entry stays, mark and email are left out only in that certain case; with no clear answer they go out |
| 5 | State of the backup: complete, running, paused, unknown | O1, D1. Unknown counts as unfinished. "Complete" only after a successful fetch in the same session |
| 6 | One shared sign-out question for five places, with the order in O1 | Test a failure and a closed page after each step; a lost answer to a logout that worked; the owning tab being another tab; a second tab reacting to the sign-out before deletion. `signOut()` clears the sign-in and changes the page by itself on success, so step 4 needs a place inside it |
| 7 | Tell "no usable setup" apart from "no answer" with certainty | A wrong I1 would offer someone with intact messages a new start |
| 8 | At cold start without sign-in, the app cannot know whether the messenger is on | Someone who never used messages here sees today's text. Launch needs a "Sign in" text there. The same after a chosen sign-out. Only after an expired sign-in does G4 appear, through the note under "Which screen opens" |
| 9 | Criterion 4 of the phase (unconfirmed device visible to the other person) has no conversation to appear in | Prove it in the package and on E1 for a contact |
| 10 | New key on a **partly restored device**, both paths | "Lost": the old backup stays complete, and the new recovery key opens all of it. "Seen": must be refused; forced without the check, the test must show the loss. Also: after "seen" on a complete device, every message is uploaded to the new backup, and an interruption between deletion and upload is repaired. Also: the conditions stop holding between N1 and the deletion; a backup appears just before the "no backup" call; the answer to creating the backup is lost, which leaves an empty backup without a key |
| 11 | What happens to messages still on a device after messages were started again elsewhere | A1, A2, R1. Test both ways: entering the new key, and starting again from this device. The texts promise nothing until this is known |
| 12 | Result record without the key, with the reason and the public marks of the old setup, bound to one account, checked before U1 | K4, K5, K6. Test an interrupted start again where the old key storage still exists beside a new identity, and an interruption between storing the private keys and uploading the device signature: finishing must leave this device signed by its owner. Test that a second account in the same browser never meets the record |
| 13 | **On a device mismatch, the old local store is not deleted at once.** It is kept until all its keys that were never backed up have been rescued into the new device or its backup, or until R3 or K4 has told the person that some could not be. Starting again tries the rescue too. Until then O1 and "Delete account" treat it as an unfinished backup. This is D-06 as now worded; research Pattern 2 still deletes at once | Deletion scheduled and cancelled, age review, replaced device. The behaviour must not depend on the reason, and nothing on screen may differ. If the sign-in itself ends, D-16 still applies: old store deleted too. The rescue (open the old store without a session, export its keys, import them) is **untested. Test it early,** before the screens that depend on it are built (R3, K4, O1) |
| 14 | `approvedAt` of the device and the time of the mark, both from the relay | A1, `StartedAgainNotice`. Never compare with the browser's clock |

**Unconfirmed risks, to be tested**

| Risk | What is known | Open |
|------|---------------|------|
| An age review ends the messenger session while messages are not backed up | Confirmed: the mapping of every device is removed, and the next resume is a mismatch. A warning beforehand would reveal the reason, so there is none | Whether the rescue in row 13 works. Until it does, messages can be lost here without warning |
| Android's back gesture on K1 and K2 | `Dialog` adds no history entry. Depending on the browser, the gesture sends `cancel` to the dialog or leaves the page. Browsers may close a dialog in spite of `preventDefault` when it is asked twice | Test in Chrome on Android: the gesture must lead to X1, and the dialog must never vanish while the app believes it is open |

**Routing walked through on paper** (not executed; rows 1, 2, 8, 12 to 16 again after the last revision). Each case reaches one screen at a time and has a way out.

| Case | Row | Screen | Way out |
|------|-----|--------|---------|
| First use | 10 | T1 | T2, T3, K1, K2, K3, K4, then D1. Stopped after T3: row 15, K1 |
| Second tab | 6 | G5 | The other tab, or it closes and the walk starts again |
| New device | 14 | R1 | R2, R3, D1. Without a key: L1, L2 |
| Expired sign-in, tab open or cold start | 2 | G4 | Sign in, then row 14, R1 |
| Signed out by choice | 1 | Today's text; no note, no G4 | Sign in, then row 14, R1 |
| Another person signs in after an expired sign-in | 10, or their own row | T1, or R1 with the text for a new device | As for first use or a new device. Note and record are gone |
| Device just confirmed by emoji, keys still on their way | 14 | G1 for up to 10 seconds, then row 16 or R1 | R2 or D1; from R1 as for a new device |
| Holds its keys, signature missing | 16 | D1, signed first | If signing gets no answer: D1 says so, sending off, tried again |
| Holds its keys, no working recovery key, no record | 16 | D1, sending off | "Make a new recovery key": N1, or K1 without a backup |
| Same, but the relay gives no answer | 11 | U1 | Try again, Close |
| Started again elsewhere, not answered | 7 | A1 | Yes or No; closing asks again |
| Same, answered yes | 13; 14 without keys | R1 | New key: R2, R3, D1. Without it: L1, L2 |
| Same, answered no | 9 | A2 | L2 to K4, "It was me after all" to R1. If P1 is impossible: P2, back to A2 |
| Same, this browser holds an old record | 7, then 8 | A1 first, then the record is deleted | As for yes or no |
| Setup stopped while preparing | 8 | K1 with notice | K2 |
| Setup stopped while saving | 8 | K1 with notice; I1 if this device doesn't hold the keys | K2, K3; from I1 also P1. Stopped again on K1: row 16, D1 offers a new key |
| Setup stopped while checking | 8 | K4 | D1 |
| New key stopped while preparing | 8 | K1 with notice | K2; X1 keeps the old key |
| New key stopped while saving | 8 | K1 with notice; N1 with notice if the last check fails; row 12 or 14 if this device lost its keys | K2. Stopped again on K1: row 16, D1 offers a new key |
| New key stopped while checking | 8 | K4 | D1 |
| Start again stopped during the identity check | 8 | L2 with notice | K1 or L1 |
| Start again stopped while removing or saving | 8 | K1 with notice; I1 if this device doesn't hold the keys | As for setup |
| Start again stopped while checking | 8 | K4 | D1 |
| Any of these, no answer | 8 | U1, K5 or K6 | Check again; every answer leads out |
| Deletion scheduled | 5 | G6 | Cancel the deletion |
| Deletion cancelled | 14 | R1, mismatch reason; old store kept | R2 with the rescue, R3, D1. Without a key: L1, L2, then K4 after the rescue |
| Sign-out while an old store is not rescued | - | O1, first version | Stay and enter the key, or sign out and lose them |

Two limits remain. A person whose strongest factor is lost cannot get past P2 (section 10, row 1). While the relay keeps refusing, U1, K5 and K6 can only be closed; that is intended (D-18).

**Checks for the finished screens**
- axe with zero serious or critical findings on every screen, dark and light, as in `workspace-sync.a11y.spec.ts`.
- Whole paths by keyboard only: setup, restore, start again, sign-out.
- 320px width and 200% zoom for K1, E3, D1 and P1; forced colours for K1 and E3.
- U1 is compared for every cause: same DOM, same announcement.
- R1 after a mismatch and R3 are compared for every cause: same DOM, same announcement.
- Escape in O1 and D3 closes only the question, not "Account & devices".
- The recovery key never appears in browser storage, the console, telemetry or the address bar.
- Manual pass with a screen reader for K1, K2, R1 and E3.

---

## 10. Decisions for the product owner

The specification is complete with the recommendations below. Each can be changed before launch.

| # | Question | Recommendation |
|---|----------|----------------|
| 1 | **Someone lost all devices, and their passkey with them.** D-13 asks for the strongest factor, so they could never start again. Is a weaker one allowed? | Yes: the next strongest, after a 24-hour wait with an email at the start. **Until decided: strict.** P2 tells this person that they can't start again at the moment |
| 2 | Is a code by email enough if the account has nothing stronger? Whoever controls the mailbox could then start again and also receives the warning | Before launch, combine it with the same 24-hour wait. **Until decided: D-13 as written.** Email counts only if the account has nothing stronger |
| 3 | Sign-out asks every time while messages are on, not only when the backup is unfinished. This goes beyond D-16 | Yes. For someone without the key, sign-out from the only device loses everything, even with a complete backup. **Provisionally decided: yes** |
| 4 | Setup says openly that messages sent while signed out everywhere can't be read later (D-15) | Keep it. It is a real limit, and people would otherwise notice it as a fault. **Provisionally decided: keep** |
| 5 | U1 gives no reason and no contact address. A person who is refused for good learns only that messages "may not be available" | Accept until counsel has decided on age questions (H-5). Then name a contact address, the same in every case |
| 6 | After "No, that wasn't me", DayFlow offers steps, but no person to help | Name a responsible person before launch, together with the report queue (H-6) |
| 7 | After answering "Under 13", a person can close the dialog, open it again and give another answer, because nothing is stored (P2 D-21) | Counsel decides (H-5). Storing a refusal would mean keeping data about a child under 13. Until then: no hint, no storage |

D-12 and D-25 also still need confirmation. L2, C1 and G1 show how they look.

---

## 11. Sources

| Source | Used for |
|--------|----------|
| `03-CONTEXT.md` | D-01 to D-30. Those that shape the screens: D-01, D-03, D-05 to D-07, D-10 to D-16, D-18 to D-21, D-25 to D-30 |
| `03-RESEARCH.md` | Patterns 2 to 7, pitfalls 2, 3, 5, 6, open questions O1 to O5 |
| `02-CONTEXT.md` | D-05, D-12, D-19, D-21, D-22, D-43, D-44 |
| Relay at `HEAD` | Profile, session, logout and device routes, their codes, the name check |
| Installed SDK 45.4.0 | Key format, seven emoji with English names, order inside `resetEncryption`, `bootstrapSecretStorage` and `setupKeyBackup` |
| `DESIGN.md`, PRD §9.12, §15.5, §18.6, §19 | Look, states, accessibility, wording |
| `apps/web/src/workspace` | Components, styles, the sync dialog as a model |

---

## Checker Sign-Off

- [ ] Dimension 1 Copywriting: PASS
- [ ] Dimension 2 Visuals: PASS
- [ ] Dimension 3 Color: PASS
- [ ] Dimension 4 Typography: PASS
- [ ] Dimension 5 Spacing: PASS
- [ ] Dimension 6 Registry Safety: PASS

**Approval:** pending
