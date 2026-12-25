# @dayflow/messenger

The encrypted client of DayFlow Messenger (ADR-0015). The only package that may import the Matrix
SDK; `matrix-sdk-only-in-messenger` in `tools/boundary-rules.cjs` enforces it.

| Entry                       | Holds                                                        | Weight                                  |
| --------------------------- | ------------------------------------------------------------ | --------------------------------------- |
| `@dayflow/messenger`        | The interface (`contract.ts`): types only, none of the SDK's | none                                    |
| `@dayflow/messenger/local`  | What this browser knows about the messenger, without the SDK | light                                   |
| `@dayflow/messenger/client` | `createMessengerClient`                                      | about 2.2 MB compressed; load it lazily |

No cryptography of its own, except wrapping the key of the local store.
