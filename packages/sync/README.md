# @dayflow/sync

End-to-end encryption and the sync loop for the user's own content (ADR-0007). The relay stores
ciphertext only. Design and limits: `docs/superpowers/specs/2026-12-23-content-sync-e2ee-design.md`.

- `vault.ts`: the account's secret, locked by a passphrase and by a recovery code
- `envelope.ts`: encrypts one change or one file
- `engine.ts`: download, apply, upload; storage and network are passed in

## Boundary rule

`sync` imports no app, storage or network code. No feature may depend on the relay retaining signals
beyond its 72-hour ring buffer (ADR-0008).
