# Payment deployment preparation on Testnet

SR-006A/B ends at offline verification. No command below submits a transaction, invokes a deployed contract, funds an account, signs, claims a source or touches a journal. A simulator can execute the proposed host function and constructor in a trial environment. Its results cannot prove deployment, initialization, future acceptance or reset recovery.

## Inputs and trust

Keep blueprint v1 unchanged. Use the payment demo, a public account-only [bindings file](RESOURCE_BINDINGS.md) and a separate strict UTF-8 JSON intent (16 KiB maximum). The payment step must depend only on its declared deployer. An additional dependency blocks this version. Supply a G address from an independently authorized binding. Never use the reserved historical Admin or create an identity to evade that reservation. The logical label in the demo grants no authority.

Place the authenticated SR-005 release at `examples/payment-demo/contracts/payment.wasm`. The CLI accepts only the reviewed 4336-byte build from [run 49782612122](https://github.com/Sumanpradhan1706/stellar-revive/actions/runs/49782612122). Supply the trusted digest separately in the intent. Do not obtain it from an untrusted local file. Rebuilt binaries require new review. The [artifact reader](WASM_ARTIFACTS.md) hashes and returns a single validated snapshot.

Save the following template privately as `.revive/payment.intent.json`. Replace both address placeholders with the same authorized deployer and the salt with an explicit, reviewed 32-byte value in lowercase hex. Example ceilings and amount illustrate units only. Review them independently. Decimal strings must be positive and canonical, without signs, whitespace, fractions, leading zeros or exponent notation.

```json
{
  "version": "sr006-1",
  "project": "stellar-payment-demo",
  "network": "testnet",
  "contract": "payment",
  "deployer": "admin",
  "source": "<authorized public G address>",
  "admin": "<same public G address>",
  "amount": "100",
  "wasmHash": "a36e8f4899c1259cf994e77bc9cd814db2a6718b487b195f8f477f39a78a625b",
  "salt": "<64 lowercase hexadecimal digits>",
  "maxFeeStroops": "1100000",
  "maxResourceFee": "1000000",
  "maxInstructions": "50000000",
  "maxDiskReadBytes": "65536",
  "maxWriteBytes": "65536",
  "validitySeconds": "120"
}
```

## PowerShell walkthrough

Use Node 24 and the repository runner. The first command after build is offline.

```powershell
node node_modules/pnpm/bin/pnpm.cjs build
$common = @('examples/payment-demo/revive.yaml', '--bindings', '.revive/payment.bindings.json', '--intent', '.revive/payment.intent.json', '--json')
node apps/cli/dist/index.js plan-deployment @common
```

Independently review the resulting C address and add it as `expectedAddress` to the intent before proceeding. The address derives from the SHA-256 of the XDR contract-ID preimage with the Testnet network ID, deployer and salt. The adapter cross-checks the SDK encoding byte for byte with a separate account-specific encoding. Neither WASM hash nor constructor arguments participate in this identity. Reusing the tuple targets the same address.

```powershell
node apps/cli/dist/index.js inspect-deployment @common
node apps/cli/dist/index.js prepare-deployment @common --operation upload --out .stellar-transactions/payment-upload.prepared.json
```

Inspection reports an observation and candidate. An occupied address always blocks, including when code matches. A missing active entry leaves archival history unknown. Upload requires missing code and a vacant address. It returns an unsigned preparation only. Creation requires a **new observation** of independently uploaded, hash-matching code with a live-through ledger beyond the observed ledger. An unsigned upload or its simulation cannot satisfy this requirement. Use the following alternative only when inspection supports creation.

```powershell
node apps/cli/dist/index.js prepare-deployment @common --operation create --out .stellar-transactions/payment-create.prepared.json
```

Retain the printed preparation digest and transaction hash independently. Inspect the unsigned body and authority tree in a trusted external workflow. Never share signed XDR or paste it into a command. Offline verification requires a separately supplied signed envelope and the same local artifact, blueprint, bindings and pinned intent.

```powershell
node apps/cli/dist/index.js verify-deployment @common --prepared .stellar-transactions/payment-create.prepared.json --digest $reviewedDigest --hash $reviewedHash --signed .stellar-transactions/payment-create.signed.xdr
```

Replace both paths and both reviewed hashes together for an upload. Output is formatted JSON, compact with `--json`. Exit 0 indicates a completed report, preparation or successful verification. A blocked inspection can still exit 0. Exit 1 indicates an argument, evidence, network, policy, signature or file failure. Errors omit raw RPC and envelope contents. No confirmation or execution flag exists.

## Validation policy

- The fixed Testnet endpoint must report a reviewed network protocol (27 or 30). Source, header, code, instance and simulation must agree on the ledger. The source header is at most 30 seconds old. Require validated account sponsorship evidence, no liabilities, subentries, sponsorship obligations or other signers, sufficient master weight, a usable next sequence and two base reserves plus the entire fee ceiling.
- The adapter uses the [simulation RPC](https://developers.stellar.org/docs/data/apis/rpc/api-reference/methods/simulateTransaction) with one unsigned host operation. Requests use an eight-second deadline and share a 32-second read budget. Strict JSON and bounded streams limit replies to 512 KiB except the existing 8 MiB latest-ledger response. Network failures, ledger drift, unsupported fields or omitted evidence can block preparation. No automatic retries or restorations.
- Upload writes only the code key and returns the digest with no auth entries. CreateContractV2 reads only the code key, writes only the expected instance key and returns its address. Require canonical transaction data, no archived entries, one successful result, and exact expected authorization. When supplied, state changes must show only the expected creation, with the reviewed code or constructor storage. Unexpected RPC representations fail closed.
- Use the observed base fee for inclusion. The positive resource fee in XDR must equal the RPC minimum and fit its separate cap. Their sum must fit the total fee cap. All caps are unsigned 32-bit decimal strings. Check instructions, disk reads and write bytes against their respective limits. Time bounds last 30 to 300 seconds. Fees and amounts are never parsed as floating-point decimals.
- The [constructor](https://github.com/stellar/stellar-protocol/blob/master/core/cap-0058.md) receives the source Address and positive i128 application amount. Creation requires one source-account authorization rooted at the exact creation with one matching `__constructor` child and no descendants. Reject address credentials, delegation, other invocations and extra entries. The one master Ed25519 envelope signature authenticates the exact Testnet body. There is no separate authorization-entry signature in this subset.
- Compare both draft and SDK-assembled transaction with separately constructed canonical XDR. Verify the original file digest, intent, source evidence, operation, bounds, resources, unsigned and signed bodies, reviewed transaction hash, hint and signature. Files are single-link regular files under the trusted ignored transaction directory, at most 512 KiB, with exclusive publication. Protect both artifacts and the local clock.

## Protocol and sponsorship evidence

The reviewed binary declares environment protocol 27, prerelease 0. The SDK version is 17.5.0. The deployment allowlist covers network protocol 27 and 30 only for this release and this operation subset. Both [v27](https://github.com/stellar/stellar-xdr/tree/v27.0) and [v30](https://github.com/stellar/stellar-xdr/tree/v30.0) retain the required transaction and account XDR arms. Protocol 30 millisecond header timestamps must truncate to the same whole seconds as the ledger close time. Matching protocol and ledger are required across separate observations. Before simulation a fresh identity check must match the source protocol. The simulator reports a ledger height, not a separately authenticated protocol. Unknown encodings, protocol changes and unsupported versions fail closed.

SR-006C-R1 adds a digest-bound [observation anchor](DEPLOYMENT_EXECUTION.md#r1-evidence-continuity) to newly prepared files. The earlier unanchored representation remains readable without rewriting. Use the updated reader for new preparations.

SR-006A/B-R1 saves the protocol in the observation of `sr006-prepared-2`. Earlier deployment preparations without this observation are rejected. Any new preparation requires fresh evidence and independent review. Blueprint and intent schemas, classic artifacts and journal records remain unchanged.

[Ledger entry reads](https://developers.stellar.org/docs/data/apis/rpc/api-reference/methods/getLedgerEntries) provide LedgerEntryData. The optional outer `extXdr` is checked if present. An explicit sponsor, malformed extension or contradiction blocks the source. Independently decode canonical AccountEntry XDR. Under [CAP-0033](https://github.com/stellar/stellar-protocol/blob/master/core/cap-0033.md#L387-L399) sponsorship of the account itself contributes two to numSponsored. Require zero sponsored and sponsoring reserves, a signer descriptor vector matching the signer list, no sponsors and no extra signers. [Stellar Core](https://github.com/stellar/stellar-core/blob/v30.0.0/src/transactions/TransactionUtils.cpp#L872-L884) gives canonical pre-v2 account arms zero counters. This rule applies only to decoded, known arms. It does not convert missing account data or malformed extensions to zero.

The read helper accepts only getNetwork, getLedgerEntries, getLatestLedger and simulateTransaction at runtime. The first simulation uses default recording with empty authorization. R5 then requests explicit enforcement twice, including for upload. The deployment adapter compares returned authorization XDR to the expected tree before assembly. Only canonical successful system and diagnostic events are supported. The payment constructor emits no application event. The RPC documentation specifies string state-change kinds, while SDK 17.5.0 declares a numeric raw type. Validate the documented wire form directly and reject other representations. The retained private RPC evidence covers unsigned upload. Positive RPC creation remains unverified.

## Remaining work

The RPC is a trusted observer. Cross-request evidence is not atomic. Simulation, apparent vacancy and local signature verification confer no permission to submit. [SR-006C](DEPLOYMENT_EXECUTION.md) uses the v4 [source journal](TRANSACTION_ATTEMPTS.md), a fresh preflight and sequence check, exclusive reservation by Testnet source across classic and Soroban operations, explicit hash-bound approval and independent reconciliation. Preserve uncertain states and historical reservations. Never use another journal, automatic resubmission or a replacement identity. No live interoperability or recovery claim is made.

## SR-006D

The [isolated host probes](SOROBAN_HOST_INTEROPERABILITY.md) supply unmodified authorization and resource XDR through test-only fixtures. Their synthetic ledger and price schedule must never be used as a public fee quote. Keep the original approved binary and protocol checks.

## SR-006D-R3

The pre-R5 command prepared from recording. The [test prototype](../packages/stellar-adapter/option-b.ts) holds recording in memory, validates its operation and authorization, then explicitly enforces twice. The first enforcement sets candidate resources. The second must reproduce the complete unsigned body and effects. Both assemblies use the original base inclusion fee plus the resource fee once. All estimates must fit the original limits. Drift, expiry, unsupported extensions, restoration or changed observations end the experiment without publishing a signable file. R3 kept this algorithm in disposable tests.

## SR-006D-R5

The CLI writes `sr006-prepared-3` with algorithm `record-enforce-freeze-1`. It validates the blueprint, public bindings, reviewed module, source eligibility and anchored observations before simulation. Three successful responses must share the initial height. A final account, header, code and instance read must match the initial snapshot including the anchor. One 32-second signal covers acquisition, including the initial observation. Every stage must still fit the transaction window and the 30-second source freshness policy. A moving ledger can block a valid intent.

1. Record the bare draft. Check the result, exact discovered authorization, diagnostics, canonical v0 transaction data, footprint and one created entry. Upload has no credentials. Creation requires exactly the source root and constructor child described above.
2. Enforce the candidate assembled with recording data. Only instruction count and resource fee may change. Require identical footprint, disk reads, writes, authorization, result and effects. Each response must independently satisfy the intent limits. Compute the total with integer arithmetic from the original inclusion fee plus the current resource fee once.
3. Assemble again using enforcement data. Compare SDK serialization and Testnet hash with independent reconstruction. Enforce this exact unsigned envelope and demand byte-identical resources, fee, body and matching effects. Fail on instability. No retries, padding or fallback.

The preparation section stores the draft hash, recording data XDR, candidate hash, common effects digest and verification digest. The latter binds algorithm, protocol, height, header, predecessor, account commitment, draft, recording data, candidate, effects and final hash. The outer transactionData, unsignedXdr and hash are final. The reviewed file digest covers the entire record including ceilings, source and time bounds. Digests establish consistency only. The signer must review the exact file and Testnet transaction hash independently. Preview rechecks the effects commitment against fresh enforcement. Any drift requires a separate new preparation and external signature. Never edit signed bytes.

Legacy v2 review retains its original semantics. It carries no R5 evidence. No journal conversion or reservation occurs during preparation. Both production dispatch restrictions remain in force. R4C-2 genuine private application remains deferred. Successful preparation does not prove transaction admission, settlement, refund accounting or deployment.
