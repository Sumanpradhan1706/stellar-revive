# Guarded Testnet account creation

SR-004B supports one classic CreateAccount operation. The source pays the starting balance and fee. The destination is a separate, declared classic public address. The owner must control the identities and independently authorize the particular transaction. No SR-004B account has been created as part of verification.

## Review and preview

Use the same trusted Git checkout and local state directory throughout. Build first, then follow [external signing](TRANSACTION_SIGNING.md). Select the Testnet network in the external tool, decode the unsigned body and verify the source, destination, sequence, starting balance, fee and expiry. Use only sign-only output. Preserve the original digest and transaction hash independently.

The example assumes existing owner-selected paths and PowerShell variables. The CLI requires the blueprint and public bindings again to catch project, alias or address drift.

```powershell
$cli = 'apps/cli/dist/index.js'
$selection = @('submit-transaction', '.stellar-transactions/demo.prepared.json',
  '--signed', '.stellar-transactions/demo.signed.xdr',
  '--digest', $digest, '--blueprint', $blueprint, '--bindings', $bindings, '--json')
node $cli @selection
```

Preview performs Testnet reads and checks source history. It creates no reservation and sends no transaction. An existing destination produces `present-unattributed`. Account presence cannot establish which transaction created it.

## Separate authorization

**The following form can write to Stellar Testnet.** It is reserved for a separately approved demonstration after independent review. The operator must supply both confirmation and the original exact lowercase Testnet transaction hash.

```powershell
node $cli @selection --confirm-testnet-submission --expected-hash $hash
```

The command verifies the original preparation digest and signature. It checks Testnet identity, reads both account keys in one [getLedgerEntries](https://developers.stellar.org/docs/data/apis/rpc/api-reference/methods/getLedgerEntries) batch and requires a matching [ledger header](https://developers.stellar.org/docs/data/apis/rpc/api-reference/methods/getLatestLedger). The two RPC methods sample independently. A ledger transition can block execution. Source evidence must be at most 30 seconds old. The signed sequence must still be current plus one. The master weight, thresholds, reserve and fee floor must agree with preparation. Both minimum balances and the full fee bid must be covered. Only confirmed destination absence can proceed.

After reserving the source, the command repeats the checks, records possible dispatch, verifies the journal and rechecks the artifact, signature, authorization and timing. It sends the original signed bytes at most once. Nothing is automatically rebuilt for resubmission. See [local attempt records](TRANSACTION_ATTEMPTS.md).

## Reconcile by hash

```powershell
node $cli reconcile-transaction --hash $hash --json
```

This command performs no blockchain write. It can append verified terminal evidence locally. An already terminal record returns its recorded outcome. Reserved or blocked attempts require owner review. For a possible dispatch the command verifies Testnet identity, inspects destination presence and looks up the original hash once. No signing files, bindings or unexpired transaction are needed. Never compensate for a missing result with another transaction.

| Exit | Meaning                                                                                                               |
| ---- | --------------------------------------------------------------------------------------------------------------------- |
| 0    | Preview ready, destination present without attribution, or confirmed success. Inspect the state.                      |
| 1    | Invalid arguments, artifact, digest, approval, selections or unknown local hash.                                      |
| 2    | Submission blocked before dispatch. A reservation can remain.                                                         |
| 3    | Unresolved attempt, unavailable journal during reconciliation, missing history or ambiguous dispatch. Preserve state. |
| 4    | Confirmed failed CreateAccount transaction. Review before deciding what to do next.                                   |

Omit `--json` for human output. JSON reports describe this invocation. `requests` counts dispatch attempts, never receipt or inclusion. Syntax errors can instead produce a sanitized stderr diagnostic. A pending acknowledgement and a later successful ledger result are distinct. An expired artifact cannot authorize submission. Expiration never unlocks an unresolved source.

The owner reported external customer creation. The guarded issuer attempt stopped before dispatch. Preserve the reservation and do not retry.

## Dispatch checks

The two inspections must agree on a repeated ledger, including its header hash, source evidence and destination absence. Consecutive headers must link. Across larger gaps the client checks ordering and time without proving ancestry. A destination that appears in a later ledger stops execution. The source remains blocked if a reservation was already published. The CLI checks the clock again after TLS authentication, before handing the body to Node. Ledger state can still change during delivery. The client cannot control when a remote server receives a request.

Use one checkout, working directory and intact state root. Exit 3 can include a local cancellation after the uncertain record was committed, even when no bytes were sent. A confirmed failure can still consume a fee and sequence. Review ledger evidence and obtain fresh source data before considering any further transaction.

## R1 diagnostics

For guarded preview and execution, the [account batch](https://developers.stellar.org/docs/data/apis/rpc/api-reference/methods/getLedgerEntries) and [header](https://developers.stellar.org/docs/data/apis/rpc/api-reference/methods/getLatestLedger) are separate observations. A canonical, validated header exactly one ledger ahead can trigger a fresh identity check, paired read and header read. Reject policy violations, stale evidence, present or unknown destinations on a split read, conflicting data, regressions, larger splits and broken adjacent links. Discard split evidence except for continuity constraints. Only coherent samples can authorize progress. Check validity around every acquisition and again before dispatch.

Both stages together allow two additional complete reads within 24 seconds from the first inspection. Preview can make at most three acquisitions and execution four. The limit never extends validity. No write is retried.

When applicable, JSON and human reports include `stage` and `reason`. Stages cover authorization, initial inspection, reservation, final inspection, uncertainty publication and the dispatch check. A blocked source can carry the earlier cause. See [record compatibility](TRANSACTION_ATTEMPTS.md#version-2-blocks). A diagnostic identifies the check that stopped progress. It does not prove why the underlying data changed.

| Reason                                                        | Meaning                                                                             |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| network-identity-mismatch                                     | Unexpected passphrase                                                               |
| rpc-timeout / rpc-unavailable / invalid-rpc-response          | Deadline, communication failure or invalid reply                                    |
| ledger-transition / ledger-regression / header-integrity      | Exhausted one-step advances, rollback evidence or inconsistent header, time or link |
| source-unavailable / source-freshness                         | Missing, mismatched or unusable source, or stale or future time                     |
| source-sequence / source-authorization                        | Unexpected sequence or unsupported signing policy                                   |
| balance-reserve                                               | Balance, liabilities, sponsorship, subentries, reserves or fees violate policy      |
| destination-present / destination-unknown                     | Positive observation or unreliable destination evidence                             |
| source-reserved / reservation-integrity / journal-publication | Existing lock, untrusted journal state or publication failure                       |
| authorization-expired / internal-validation                   | Upper bound reached or unclassified validation failure                              |
| unknown-historical-cause                                      | A v1 block has no recorded reason                                                   |
