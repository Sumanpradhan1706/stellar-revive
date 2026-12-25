# Guarded Testnet deployment and reconciliation

**Live deployment is disabled.** The public CLI can preview a signed upload or creation and inspect a recorded attempt. It cannot send either transaction. The coordinator has no production dispatch port. The internal deployment socket always throws. No configuration or environment variable changes either restriction. Replacing them requires a separate source review after compatible host traces and explicit owner approval.

## Preview

Build from the repository root and follow [deployment preparation](DEPLOYMENT_PREPARATION.md). Use the original pinned intent, a reviewed external signature and independently retained SHA-256 values. Keep private files out of version control. In PowerShell, supply the two review values independently for each operation. The following example previews an upload.

```powershell
$reviewedDigest = Read-Host 'Reviewed preparation SHA-256'
$reviewedHash = Read-Host 'Reviewed Testnet transaction hash'
$common = @('examples/payment-demo/revive.yaml', '--bindings', '.revive/payment.bindings.json', '--intent', '.revive/payment.intent.json', '--json')
node apps/cli/dist/index.js submit-deployment @common --network testnet --operation upload --prepared .stellar-transactions/payment-upload.prepared.json --signed .stellar-transactions/payment-upload.signed.xdr --digest $reviewedDigest --hash $reviewedHash
```

For creation use `--operation create`, the separate `payment-create.prepared.json` and `payment-create.signed.xdr`, and their own reviewed values. Never derive approval from CLI output. The optional `--confirm-testnet-deployment <hex>` must independently repeat the reviewed hash. A valid confirmation still yields `execution-disabled` after successful checks. Neither path reserves the source. Preview uses the network and can expose the unsigned transaction to the fixed Testnet simulator. No signed envelope is sent for simulation.

The CLI reopens the blueprint, bindings, intent, WASM and transaction files. It requires the exact canonical [R5](DEPLOYMENT_PREPARATION.md#sr-006d-r5) `sr006-prepared-3` or legacy `sr006-prepared-2` file with trailing LF. Each operation has one source, identical administrator, deterministic Testnet contract address, explicit salt and positive i128 constructor amount. It accepts only the reviewed release and network protocols 27 or 30 matching preparation. The WASM declares 27.0. Only upload without authorization entries or CreateContractV2 with the exact source-account root and constructor child is supported. Delegated credentials, additional operations, fee bumps and restoration are rejected.

A fresh source, code and instance snapshot must agree with the decoded header. The source ledger cannot regress. Its close time must be at most 30 seconds old. Verify sequence, thresholds, signer restrictions, zero subentries and liabilities, sponsorship, base fee and reserve. Require the two base reserves plus the maximum total fee. Reject occupied addresses, duplicate uploads and creation without matching active code. [Simulation](https://developers.stellar.org/docs/data/apis/rpc/api-reference/methods/simulateTransaction) uses `authMode=enforce` on the original assembled unsigned body with the reviewed authorization entries. The RPC may omit recorded auth in this mode. Any supplied nonempty tree must exactly match. The host result, ledger, events and any reported changes must pass the preparation checks. Resource XDR including footprint and fee must remain identical. Changed requirements need fresh preparation and review.

### R1 evidence continuity

New preparations include `observation.anchor` with the decoded header hash, previous-ledger hash and a SHA-256 commitment to the account XDR and last modification height. These hashes are covered by the preparation file digest. Older canonical `sr006-prepared-2` files remain readable. Their preparation ledger has no cryptographic link to a later header. Strict older readers will reject new files, so upgrade cooperating tools together. Never edit a prepared file to add or remove evidence.

Both execution inspections must carry all three hashes. At equal heights the complete validated source, account commitment and both header hashes must agree. Adjacent heights require the later header to reference the earlier hash. A height increase requires a strictly later close time. Larger gaps provide ordering only. A balance may change at a later height if all source policies still pass. Conflicting final observations block dispatch and retain the claim.

## Controlled execution

Only controlled tests connect the coordinator to a synthetic transport. The coordinator checks explicit approval and the [shared journal](TRANSACTION_ATTEMPTS.md), publishes a reservation, repeats file and network checks, then durably publishes uncertainty. It verifies the files and journal head before dispatch. The adapter checks the same signature, envelope digest, approval and uncertain record. It verifies the claim again after TLS setup and checks the deadline and validity immediately before writing. An error, premature close or cancellation invalidates a pending claim callback before it can write a body. There is one bounded [sendTransaction](https://developers.stellar.org/docs/data/apis/rpc/api-reference/methods/sendTransaction) request at most. No redirects, endpoint options, automatic retries, upload-to-create chaining or contract calls are available.

| Evidence                                                            | Durable decision                                                          |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Reserved, interrupted before uncertainty or blocked by final checks | Retain the claim. No automatic closure.                                   |
| Uncertainty published                                               | A write may have happened even if no response was saved.                  |
| PENDING or DUPLICATE                                                | Pending confirmation. Neither proves inclusion.                           |
| ERROR, TRY_AGAIN_LATER, transport loss or invalid acknowledgement   | Unresolved. Keep the source reserved.                                     |
| Validated successful or failed ledger result                        | Append the terminal decision. A later attempt requires a higher sequence. |

## Reconcile

```powershell
node apps/cli/dist/index.js reconcile-deployment --hash $reviewedHash --json
```

Run in the same trusted workspace. This requires the journal and the transaction hash only. It can append a validated terminal decision locally. One bounded [getTransaction](https://developers.stellar.org/docs/data/apis/rpc/api-reference/methods/getTransaction) lookup checks the network, history range, signed envelope digest, signature, transaction hash, exact body, inclusion time, result and metadata. The latest history ledger and close time must match a fresh canonical header. Ledger movement can require a later independent read. NOT_FOUND, expiry, possible reset, conflicting evidence or a lost terminal publication cannot authorize a replay. Keep all records intact. A reserved or blocked entry has no recovery transition here. Use the classic reconciliation command for classic hashes.

R1 checks both transaction-level change collections before either terminal outcome. The supported [TransactionMetaV4](https://github.com/stellar/stellar-xdr/blob/v30.0/Stellar-ledger.x#L534-L548) shape requires a source account state and update before operations, with exactly the sequence increment and its ledger and close time extension. No transaction-level changes after operations are supported. Code, instance and TTL changes belong exclusively to the operation. Ambiguous metadata leaves the attempt reserved.

The [fee debit and post-apply fee processing](https://github.com/stellar/stellar-xdr/blob/v30.0/Stellar-ledger.x#L585-L596) are separate from the apply metadata. [Core 27](https://github.com/stellar/stellar-core/blob/v27.0.0/src/ledger/LedgerManagerImpl.cpp#L2859-L2895) and [Core 30](https://github.com/stellar/stellar-core/blob/v30.0.0/src/ledger/LedgerManagerImpl.cpp#L3116-L3153) process Soroban refunds after the transaction set. The sequence pair must preserve the already debited balance. It need not equal the preparation balance. The result fee remains bounded by the signed fee. This check does not independently reconstruct the [fee and refund breakdown](https://developers.stellar.org/docs/learn/fundamentals/fees-resource-limits-metering).

Success requires one matching operation and canonical v4 metadata with the expected result commitment, no operation events and creation of exactly the expected resource and its TTL. Upload checks the actual code digest. Creation checks the derived address, executable and initial Admin, Amount and Count. Failure requires txFailed, one failed host operation, no return and no operation metadata. Other shapes remain unresolved pending review.

A separate ledger read checks current code bytes, lifetime, instance and available constructor state. Missing, changed or expired resources do not invalidate recorded inclusion. A later matching observation alone cannot establish historical execution. RPC observations rely on the trusted endpoint and do not provide consensus proofs. Archived entries and missing history may remain unverifiable.

| Exit | Meaning                                                                                  |
| ---- | ---------------------------------------------------------------------------------------- |
| 0    | Successful preview or confirmed success with the expected current evidence               |
| 1    | Invalid input, missing attempt or rejected checks                                        |
| 2    | Disabled, reserved, blocked, consumed sequence or incomplete current effect verification |
| 3    | Pending, unresolved, inconsistent history or uncertain journal publication               |
| 4    | Confirmed ledger failure                                                                 |

Use `--json` for compact reports. Argument parser errors use sanitized stderr. Never infer authorization from an exit code. If publication is uncertain, preserve the directory and reconcile the same hash. Do not edit, release or replace historical claims.

## Evidence boundary

Synthetic fixtures exercise wire encodings and transaction decisions. Additional tests use authenticated payment bytes and synthetic responses. Neither exercises a real host. The [host lifecycle](https://github.com/stellar/rs-soroban-env/blob/v30.0.1/soroban-env-host/src/host/lifecycle.rs#L183-L291) and [simulation source](https://github.com/stellar/rs-soroban-env/blob/v30.0.1/soroban-simulation/src/simulation.rs#L173-L202) inform these expectations. Before enabling any writes, independently reproduce recording and enforcement on a compatible isolated host and verify authorization trees, fees, footprints, return commitments, TTL changes and constructor storage. Review actual success and failure metadata and ledger timing. No live deployment, recovery after reset or distributed exactly-once guarantee has been demonstrated.

## SR-006D

The [isolated host probes](SOROBAN_HOST_INTEROPERABILITY.md) check preview against the enforcing estimate. A different resource encoding must stop preview. These probes cannot establish inclusion, fee refunds or terminal journal eligibility. Both production dispatch restrictions remain in place.

## SR-006D-R3

The [controlled replay](SOROBAN_HOST_INTEROPERABILITY.md#sr-006d-r3) signs only the stable disposable candidate with a synthetic fixture and passes the retained file digest and transaction hash to the existing verification and guarded preview commands. A separate enforcement observation must still match exactly. Repricing rejects the unchanged signed body. Any future change requires fresh preparation and separate approval and signature. Neither production dispatch restriction changes. No retry, closure or journal migration is authorized.

For v3, reconstruct the recording candidate and the enforcement-derived final body separately. Preview must reproduce the final transaction data and the committed effects. Recording estimates never authorize drift in a signed transaction. A changed fee alone requires new preparation and signature. Production dispatch remains disabled at both boundaries.
