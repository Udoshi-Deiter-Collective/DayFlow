---
quick_id: 261224-tot
type: quick
description: Make setting up an authenticator app understandable
date: 2026-12-24
---

# Quick 261224-tot — Understandable authenticator setup

## Finding

The setup shows a secret key, eight recovery codes, a field "6-digit app code" and "Confirm TOTP". It
has no QR code and does not say what to do or what to type. The relay already returns `otpauthUri`.

## Tasks

1. **Shared rules.** `authenticatorCodes.ts`: the key in groups of four, the QR code as an SVG path,
   what a typed entry is (code, recovery code, setup key, something else), and the messages.
2. **Workspace.** `AuthenticatorSetup.tsx`, loaded with the first setup: three steps, copy and
   download, own error line, an end state for a setup that ran out.
3. **Alpha.** The same panel in `authenticator-setup.js`, loaded on demand. A Vite plugin puts the QR
   library from `node_modules` next to it, so there is one version, set in the lockfile.
4. **Words.** No "TOTP" in the account and identity-check dialogs.
5. **Tests.** Decode the QR code as drawn, in both themes; no request with the secret; clearing on
   close; wrong, expired and mistaken entries; axe and 320px; both clients.

## Constraints

- Web only. The relay, the initial bundle and `STATE.md` stay as they are.
- QR library: `lean-qr` 2.7.4 (MIT, no dependencies). Decoder for tests only: `jsqr` 1.4.0.
