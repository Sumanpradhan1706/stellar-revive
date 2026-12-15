# Transaction lifecycle

SR-004A provides the original controlled library workflow below. SR-004B adds a separate [guarded application workflow](ACCOUNT_CREATION.md) with [durable records](TRANSACTION_ATTEMPTS.md). It reuses the verifier and RPC parser. The original library has no default live sender.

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

Preserve the hash and investigate uncertain results with the owner. The original library workflow alone has no journal. The guarded CLI gates dispatch on durable per-source records, fresh evidence and separate authorization. It allows eight seconds per exchange, one dispatch and up to three lookups. Reconciliation uses one lookup per uncertain hash. Historical confirmation checks the returned envelope against the stored signed digest and reconstructed Testnet hash. Canonical result XDR, fee, ledger and operation must agree. Missing history, changed sequence and account presence alone never resolve an attempt. There is no distributed exactly-once guarantee.

## Guarded CLI timing and attribution

The guarded workflow has separate deadlines from the original two-second library workflow. Initial and final acquisition share one monotonic 24-second deadline, including any reacquisition and elapsed reservation work. Journal operations are never cancelled to enforce a network deadline. Each transaction exchange has eight seconds including connection and response streaming. Preview budgets 24 seconds of network time. Authorized execution budgets 57 seconds across two inspections, one send, three lookups and two half-second delays. Restart reconciliation budgets 16 seconds for destination inspection and eight for history. These are nominal network and polling bounds. Filesystem work, Git, scheduling delays and synchronous processing can extend wall time.

The adapter accepts positive integer seconds or canonical decimal strings within the supported uint32 range. Within a run, a history tip cannot contradict the acknowledgement. Inclusion must follow the recorded observation and fall within the original time bounds. Historical verification checks the canonical envelope, signer, exact signed digest and locally reconstructed transaction hash. The result must agree with the single operation and reported success or failure. A failed transaction can charge a fee and consume sequence. Reconciliation checks ledger evidence even after local expiry.

Regression, contradictory close times or inconsistent headers can indicate a reset or an inconsistent RPC view. The journal retains observation and inclusion evidence. It does not retain every RPC tip. A reset followed by a plausible higher ledger, a fork across a gap or a dishonest endpoint can evade detection. Preserve state and stop on suspicion.
