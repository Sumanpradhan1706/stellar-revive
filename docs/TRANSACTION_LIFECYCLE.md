# Transaction lifecycle

SR-004A provides a controlled library workflow. There is no CLI submit command, default sender, automatic signer or production connection for transaction writes.

| State                   | Evidence                                                               |
| ----------------------- | ---------------------------------------------------------------------- |
| prepared                | A bounded Testnet body and hash were constructed.                      |
| signed-verified         | Rebuilding the artifact and checking the external signature succeeded. |
| ready-for-authorization | The caller must separately approve this exact Testnet hash.            |
| submission-attempted    | The injected transport was invoked once.                               |
| pending                 | The response acknowledged receipt or a duplicate.                      |
| confirmed-success       | Matching ledger evidence includes a successful CreateAccount result.   |
| confirmed-failure       | Matching ledger evidence includes a failed CreateAccount result.       |
| outcome-unknown         | Confirmation is missing, inconsistent, unsupported or timed out.       |

Core `createLifecycle` binds trusted dependencies during application setup. The application’s `runLifecycle` rechecks the signed artifact at invocation and returns the hash, state, ordered history and lookup count. A signature permits use of a transaction on the network. It does not express a decision to send it now. Without the exact hash, Testnet selection and literal submission approval the function stops before calling the transport.

The adapter accepts a caller-supplied JSON-RPC exchange. The caller cannot replace the application verifier with a claimed result. Trusted code controls setup, the clock, the original digest and the authorization decision. The authorization object records an explicit choice and does not authenticate an operator. The library cannot isolate hostile code running inside its process. Tests provide synthetic replies. The exchange must honor cancellation and limit buffering. The adapter checks the returned text size (512 KiB), duplicate fields, RPC ID and transaction identity. [sendTransaction](https://developers.stellar.org/docs/data/apis/rpc/api-reference/methods/sendTransaction) PENDING or DUPLICATE starts read-only lookup. ERROR and TRY_AGAIN_LATER leave the outcome uncertain. There is no automatic retry of a write.

[getTransaction](https://developers.stellar.org/docs/data/apis/rpc/api-reference/methods/getTransaction) must match the locally calculated hash. Confirmation also requires a consistent ledger interval, close time, exact envelope and canonical result XDR consistent with status and operation. Unsupported failure forms remain unknown. NOT_FOUND can reflect propagation or retention limits. Missing inclusion fields and [zero-valued RPC fields](https://github.com/stellar/go-stellar-sdk/blob/main/protocols/rpc/get_transactions.go) both permit bounded polling. Contradictory hashes, fee-bump fields and inconsistent ledger times yield an unknown outcome. At most three lookups run, spaced by 500 ms after an inconclusive NOT_FOUND. Each exchange has a two-second deadline, giving a nominal upper bound of nine seconds including waits. A local timeout cannot cancel a write already accepted remotely.

Preserve the hash and investigate uncertain results with the owner. Never infer nonexecution from absence, rebuild automatically or replay a signed envelope. No durable transaction record or sequence lock exists. The Friendbot reservation is separate. SR-004B requires owner-approved submission, fresh inspection of the source and destination (require confirmed destination absence and block unknown or present state), durable attempts, per-source sequence coordination and reconciliation across restarts before live use. There is no cross-process or distributed exactly-once guarantee.
