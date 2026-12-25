---
phase: 03-encrypted-client-core
plan: 25
status: tasks 1 and 2 done; task 3 (live) for D1 to D3 and E1 to E4 with a device of one's own
completed: 2026-12-25
---
# Phase 3 Plan 25: Devices, a new key and emoji Summary
D1 to D3, N1 and E1 to E5 exist, open from the key screens and from the chats, and are tested with a pretended relay and package. In the real app the list of devices stays empty until the relay and the package can answer (below).

## Commits
`3374738` the join, `1bc05bc` the screens, `ad18c9f` the wiring, `6b70258` tests of the ways in.

## How it behaves
- `devices.ts` joins the relay's list with the package's judgement by `matrixDeviceId`. A device that only the package knows is shown as "Unknown device", not confirmed, and is never hidden. One that only the relay knows is not confirmed. Without an answer of the package nothing is called confirmed or unconfirmed, and nothing can be checked.
- D1 asks the package whether a new key is possible, and again when N1 opens. The screens only show its answer. A closed button stays focusable and is tied to its reason. Without a backup on the server N1 is skipped.
- N1 has no main button. If the first answer is closed, the second is closed for the same reason.
- D3 signs out another device only. This device has no such button, and the code refuses it too.
- E1 to E5 follow the package's one comparison (`CompareView.tsx`). E3 has two equal buttons and a numbered list of names for screen readers; after "same" the focus goes to the waiting text. "Ended" and "different" are told apart. A comparison that cannot begin says so and never why.
- A request to compare opens while the chats or the messenger's dialog are open, not over a key or identity screen.
- Under the Privacy Curtain a contact is "this person". C1 now offers "Compare emoji with {name}".

## Where it opens
K4 and R3 ("Devices and recovery key"), a new key that the last check stopped (N1 with its notice), D1 with the reason `unsigned`, Message settings, the contact's menu, C1, and L1's "Use one of these devices".
`MessengerDialog` and `MessengerFlow` take `startAt` for this; `KeyFlow` takes `onDevices`.

## Checks
11 unit tests for the join; `messenger-devices.a11y.spec.ts` (22) and `messenger-compare.a11y.spec.ts` (16): axe at 1280 and 320px in both themes, D1 and E3 at 200% zoom, E3 in forced colours, keyboard only.

## Not built
- Task 3, `browser-app-devices.itest.ts` (2 of 2 live): D1 with the relay's names, D2, D3 signs the other browser out of DayFlow, E1 to E4 confirm it and it gets the keys. The second browser answers from the test page: the app shows an incoming comparison only on a device that is ready, so a keyless one cannot accept in the app.
- Not live: a comparison with a contact (row 9), N1 on a partly restored device, the button from R1. Live since the join: "Devices and recovery key" on K4 of a new setup (one row, this device, confirmed) and on R3 (two rows, none unconfirmed), in `browser-app-setup.itest.ts` (4 of 4) and `browser-app-restore.itest.ts` (6 of 6).
- After D3 the list on D1 still had two rows for 60 s in the live run. The relay listed one. Not searched further.
- `8768d1f` (lane together, 3 of 3 live): after D3 Synapse holds no session and no device of the signed-out browser; D1 "Make a new recovery key", N1 "I lost my key", K1, K2, K4 "Your new key works", and a new browser opens with the new key and not with the old one. `0218d8f` (4 of 4 live): "They are different" after the other side said "same" gives E5 on the app's side and `different` on the other, D1 still says "Not confirmed", and the second browser has no keys. `b4893ff` (5 of 5 live): N1 "Someone may have seen my key", K1, K2, K4 "Your backup is being made again"; Synapse then holds one backup version and not the earlier one, and a new browser opens with the new key only.
- "Revoke" in `AccountSecurityDialog` does not ask D3's question: that file is in the workspace chunk, and the first load has fewer than 30 bytes left.
- O1's "Make a new recovery key" is not connected. A request to compare is not held back while O1 is open.
- `266b405` (lane together): L1 and R1 offer the devices that the identity signed and the relay knows (`otherToCompareWith`), because a browser without keys confirms nothing itself. `browser-app-other-device.itest.ts` (1 of 1 live): L1 "Use this device", E1 to E4 from the keyless browser, the identity stays, the keys and the earlier messages arrive, the next opening shows the chats.
- After E4 on a new device "Done" opens R1 again ("Enter your recovery key") until the keys have arrived; nothing tells the person to wait. Seen live, not changed.

## Deviations
- "Enter my recovery key" from D1 or N1 opens R1 with the text for a new device.
- `signOutCallers.test.ts` lists `devicesPlace.ts` as a place that signs out another device after D3 has asked.
- The ended comparison has the heading "The comparison ended" and the text "Nothing was confirmed."
