# Local transaction attempts

The CLI maintains an append-only history under `.revive/transactions/testnet-<source-public-address>/<number>/record.json`. Friendbot reservation files remain separate. The source public identity and network determine contention across projects, aliases and transaction hashes. Different sources can progress independently.

## Version 4 deployment attempts

[SR-006C](DEPLOYMENT_EXECUTION.md) adds a strict `SorobanDeployment` intent containing the public source, validity and canonical unsigned `sr006-prepared-2` snapshot. This permits independent reconstruction after restart. The digest covers the original preparation including its trailing newline. A separate digest identifies the signed base64 text. No signature is saved. The reader checks the exact deployment body at each reservation, recomputes the preparation digest and validates subsequent links and transitions. Only blocked v4 records carry a diagnostic.

The 16 KiB cap applies only to v4 because uploads contain unsigned WASM XDR. Versions 1 through 3 keep the 4096-byte limit and original encodings. Upgrade all cooperating readers together. Unknown versions and broken or missing claims fail closed. Never migrate older histories or start another journal around a reservation. Local claims coordinate processes sharing one trusted directory. Checksums cannot detect wholesale rollback of that directory from backup. Older reserved and blocked states remain absorbing for recovery.

## Version 1

Each canonical UTF-8 record contains `data` and its SHA-256 checksum. Data includes a UUID, complete public intent (network, project, logical names, public addresses, starting stroops, fee and lifetime), transaction hash, preparation digest, SHA-256 of the canonical signed base64 text, expected next source sequence as a decimal string, time bounds, observation ledger and close time, creation and update times in Unix seconds, state, optional confirmation ledger and inclusion time (`includedAt`) and previous record checksum. The signed envelope and private signing credentials are never journaled.

The reader enforces a 4096-byte cap, strict fields, canonical representation, no duplicate keys, chain consistency and reconstructed transaction hash. Checksums detect damage and cannot authenticate a directory controlled by an attacker.

## Version 2 blocks

R1 emits v2 only for new `reserved → blocked` records. The same canonical fields and checksum linkage apply. A required strict `diagnostic` object holds only the enumerated stage and reason from [account creation](ACCOUNT_CREATION.md#r1-diagnostics). Only reservation, final inspection and uncertainty publication stages can annotate a block. The retained observation is the reservation evidence. It does not establish the ledger at failure.

All v1 records remain readable without rewriting. A v1 block reports `historical` and `unknown-historical-cause`. Older readers reject v2, so upgrade all cooperating readers together. Never downgrade around a blocked record. Reserved and blocked reconciliation still exits 3. Neither version releases the source.

Pre-reservation failures have no durable attempt. Failed integrity checks must not append to suspect history. If the diagnostic append itself fails, the report retains the primary reason and adds `diagnosticPublication: unconfirmed`. A successful publication followed by lost acknowledgement can leave a newer head. Exact predecessor checks prevent replacement. After uncertainty, R1 reports pre-dispatch errors to the caller only and preserves the existing possible-dispatch state. No exception, stack trace, signed envelope or RPC payload belongs in diagnostics.

### Lost reservation acknowledgement

A `reservation` stage failure with reason `journal-publication` and zero requests can leave a durable reservation. The journal can publish the numbered directory and then fail during synchronization or verification before the caller receives a snapshot. The response can omit the attempt ID even though the reservation exists. Preserve the hash and state directory. Use read-only reconciliation by hash for a recorded reservation. An intact `reserved` head returns exit 3 and blocks later submissions from the same source across aliases and projects. A missing result cannot authorize a retry. Do not remove claims or records.

[Pre-dispatch closure](PRE_DISPATCH_CLOSURE.md) is a design proposal only.

## Version 3 for ChangeTrust

All states of a ChangeTrust attempt use v3 with a strict v2 intent. The holder is the source. The intent binds the logical asset name, issuer name and address, code, representation and exact positive limit in ten-millionths. The original preparation digest binds evidence that is not repeated in the journal. Only a blocked record has a diagnostic and it is required there. The same record cap, canonical checksum, source key, exclusive claims and state transitions apply. Operation-specific reasons include `issuer-unavailable`, `issuer-policy`, `trustline-present` and `trustline-limit-conflict`.

The reader reconstructs the transaction hash at each reservation and verifies every subsequent link against the exact immutable attempt. A source history may cross operation formats only after a terminal record and with a higher sequence. Existing CreateAccount records retain v1 and R1 block v2 bytes. Older readers cannot parse v3. Upgrade cooperating processes together. There is no rewrite, fallback to an older schema, or permission to skip unreadable history. The protected historical v1 Admin block remains absorbing across both operations.

## Permitted transitions

| Current state                          | Permitted next record                                                    | Meaning                                                                                           |
| -------------------------------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| No record                              | reserved                                                                 | One process wins the next numbered slot.                                                          |
| reserved                               | blocked or submission-uncertain                                          | Final checks failed or dispatch may now occur.                                                    |
| submission-uncertain                   | pending-confirmation, unresolved, confirmed-success or confirmed-failure | The result may be lost. A restart may confirm by hash.                                            |
| pending-confirmation                   | unresolved, confirmed-success or confirmed-failure                       | PENDING or DUPLICATE requires separate ledger confirmation.                                       |
| unresolved                             | confirmed-success or confirmed-failure                                   | Only validated historical evidence can advance the source.                                        |
| blocked                                | None                                                                     | Preserve for owner review.                                                                        |
| confirmed-success or confirmed-failure | reserved for a new attempt                                               | Require fresh evidence at or after the confirmation ledger and a strictly higher signed sequence. |

No transition occurs on timeout, unsupported evidence or lost history unless the command can record a conservative state. A retained uncertain or pending record still blocks further submissions. If a terminal write is interrupted, run [reconciliation](ACCOUNT_CREATION.md#reconcile-by-hash) again. Reconciliation reads a committed terminal record or repeats the read-only lookup. It never replays the transaction.

## Publication and failure boundaries

A process creates a private staging directory under `.revive/transaction-stage-<uuid>`, exclusively creates the record and syncs its contents. Before publishing a reservation it exclusively creates an empty `claim-<number>` directory inside the source directory. The claim remains permanently. A claim without a reservation, an unexpected entry, a missing intermediate slot or a corrupt chain stops the scan. The process renames the complete nonempty staged directory to the next numbered slot. A crash before the claim leaves no authority to dispatch. A crash between claim and publication requires investigation. Pre-review experimental records lacking claims or inclusion fields fail closed. There is no automatic migration. Cooperating writers cannot replace an occupied nonempty slot. Before dispatch the winner reopens the journal and compares directory, slot and file identities, contents and checksums. Abandoned staging directories have no authority to dispatch. They are preserved. A published reservation survives process death even if no bytes left the process.

Use one trusted local filesystem with stable file identities and atomic directory rename. Files are synced on all platforms. POSIX additionally requires directory sync after publication, including both rename parents. Group- or world-writable journal directories and records fail checks on POSIX. Windows does not provide the same directory durability through these Node APIs. Power loss, hardware faults, malicious rewrites, directory rollback or deletion can defeat these assumptions. Restrict local permissions, keep the journal intact and never change directories to bypass a block. Scans are bounded to 2048 committed slots per source plus their reservation claims and 256 source directories. Hash lookup checks the full catalog before returning. Damage to another source can prevent lookup. Losing a tail record can expose an earlier blocking state. A consistent rollback of both records and claims, or removal of a complete state root, cannot be detected from this directory alone. Stop for owner review if limits, corruption or access failures are encountered.

There is no force unlock, expiry cleanup, replay, distributed lock or exactly-once guarantee. Other machines, independent state roots and external wallets can consume the same sequence. Testnet reset recovery remains future work. A regressing ledger or sequence is a reason to stop, preserve the evidence and investigate.
