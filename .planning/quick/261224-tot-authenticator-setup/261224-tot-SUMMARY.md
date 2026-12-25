---
quick_id: 261224-tot
status: complete (committed on fix/authenticator-setup, not pushed, not deployed)
date: 2026-12-24
---

# Quick 261224-tot — Understandable authenticator setup summary

## Outcome

Both web clients show three steps: scan a QR code, save the recovery codes, type the code that the app
shows now. A wrong, mistaken or late entry gets an explanation next to the field. Adding a passkey
says in the panel what happened, and the last passkey does not go without a question.

## Decisions

- **QR library:** `lean-qr` 2.7.4, exact, MIT, no dependencies. The repository had nothing usable.
  An own encoder would need error correction and masking for no gain. The workspace gets it in the lazy
  chunk `AuthenticatorSetup`; the Alpha page gets the published file, with its license, from the build
  (`apps/web/alpha-qr.ts`). `jsqr` 1.4.0 (Apache-2.0) reads the code back in tests only.
- **SVG in the page:** no image address, so no request. The secret is in the page only while a setup is
  open. The link for an app on the same phone is an `otpauth:` address, as asked.
- **File and clipboard:** `dayflow-recovery-codes.txt` names the service, not the account or key. The
  clipboard gets only the codes, or only the key.
- **Lost answer:** after a request without an answer the panel does not claim that nothing was changed.
  For passkeys the list decides: a passkey that is new in it was added.
- **Refreshing the panel** keeps what is on screen, so focus and entries are not lost.
- **Last passkey:** the authenticator is named, but not as a way to sign in, because it is none.

## Also fixed

- The account cards were wider than a 320px screen.
- The security log scrolls and could not be reached by keyboard.

## Changed older assertions

`workspace-identity-check.a11y.spec.ts`: new button, label and title texts, and a click on "Yes,
remove it" before the last passkey goes. Its helpers moved to `fixtures/account.ts`.

## Open

- "TOTP" is still in the administration console and in relay messages. The clients catch the entries
  that would bring up such a message in these dialogs.
- Not tried: a real phone camera, real authenticator apps, the `otpauth:` link on iOS and Android,
  Safari, Firefox and a real screen reader.
