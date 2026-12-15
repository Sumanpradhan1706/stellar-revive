# Guarded classic trustline creation on Testnet

SR-004C extends the same four transaction commands as [CreateAccount](ACCOUNT_CREATION.md). The holder is the source and pays the network fee. A trustline sets the maximum credit balance the holder accepts from one issuer. It transfers no asset units. [Issuer access controls](https://developers.stellar.org/docs/tokens/control-asset-access) can still prevent use.

## When to stop

[ChangeTrust](https://developers.stellar.org/docs/learn/fundamentals/transactions/list-of-operations) can create, update or delete a line. StellarRevive accepts only a positive limit for a line observed absent. It refuses a known existing line, even at the requested limit. Stellar has no atomic create-only condition on this operation. A concurrent transaction using the holder as an operation source could establish a line between the final read and ledger application without consuming the holder's transaction sequence. The signed operation could then update that line. Require exclusive control of all holder activity throughout the signing window. If this cannot be assured, stop before signing. A matching confirmation proves operation success without proving the line was new at application time.

Use a trusted checkout, intact journal, correct clock and two existing, distinct, authorized Testnet identities. Do not change state roots, identities or projects to work around an unresolved source. The historical Admin block remains protected. This guide describes the interface for a separate owner-controlled exercise. SR-004C verification uses synthetic data only.

## Select and prepare

The [payment blueprint](../examples/payment-demo/revive.yaml) declares holder `customer`, asset `shopusd`, code `SHOPUSD` and account `issuer`. Supply matching [public bindings](RESOURCE_BINDINGS.md). The example bindings file is intentionally empty. Set PowerShell variable `$bindings` to an appropriate public file and choose fresh local filenames. Build before invoking the CLI.

```powershell
node apps/cli/dist/index.js prepare-transaction examples/payment-demo/revive.yaml --bindings $bindings --source customer --operation change-trust --asset shopusd --limit 100.25 --max-fee-stroops 200 --valid-for-seconds 120 --out .stellar-transactions/line.prepared.json --json
```

The limit is required because blueprint v1 specifies no desired limit. Use a canonical decimal from `0.0000001` through `922337203685.4775807`. No sign, exponent, leading zero padding, trailing fractional zeros or rounding. The example encodes `1002500000` ten-millionths in `limitUnits`. The fee bid is 100–10000 stroops and must cover the observed base fee. Validity is 30–300 seconds.

Each acquisition verifies the Testnet passphrase and reads both accounts and the line in a single three-key request. Both accounts must exist. The independently read header must match that ledger and protocol and pass hash, time and freshness checks. Preparation stops on a split observation. Submission permits only [bounded R1 reacquisition](ACCOUNT_CREATION.md#r1-diagnostics). The header must be no more than 30 seconds old. Issuer flags, holder sequence, thresholds, base reserve and base fee must still match preparation.

The holder needs one master signature covering low and medium thresholds, no extra signers, subentries, sponsorship or liabilities, and native stroops covering three [base reserves](https://developers.stellar.org/docs/learn/fundamentals/lumens) plus the full fee bid. The third reserve covers the new subentry. This policy excludes a second line on a holder that already has one. The issuer does not sign. Its authorization-required flag indicates a later approval may be necessary.

## External signature and preview

Retain the exact preparation digest and transaction hash independently as `$digest` and `$hash`. Review the unsigned envelope in a trusted sign-only tool. Check Testnet, holder, exact case-sensitive code and issuer, amount ceiling, fee, next sequence, time bounds and one operation. Stop on any difference. Follow [private file transfer rules](TRANSACTION_SIGNING.md) for the complete signed envelope. Never broadcast from the signer.

```powershell
node apps/cli/dist/index.js verify-transaction .stellar-transactions/line.prepared.json --signed .stellar-transactions/line.signed.xdr --digest $digest --json
node apps/cli/dist/index.js submit-transaction .stellar-transactions/line.prepared.json --signed .stellar-transactions/line.signed.xdr --digest $digest --blueprint examples/payment-demo/revive.yaml --bindings $bindings --json
```

Verification is offline. Preview repeats verification and checks the declarations, bindings, current evidence and shared source journal. It requires no confirmation options and creates no reservation. Check `preview-ready`, the exact hash, holder, issuer, code, limit, fee, expiry and zero requests. Preview grants no permission to send.

## Separate authorization and reconciliation

Only the owner may decide to execute. For a separately approved run, the execution interface adds both `--confirm-testnet-submission` and `--expected-hash $hash` to that exact preview command. This enables a real write. The engine reserves the holder, repeats the entire observation, verifies authorization, publishes uncertainty, checks the journal and dispatches at most once. Never repeat an uncertain command. Preserve the hash and state directory even if the initial publication acknowledgement was lost.

```powershell
node apps/cli/dist/index.js reconcile-transaction --hash $hash --json
node apps/cli/dist/index.js inspect examples/payment-demo/revive.yaml --bindings $bindings --json
```

Reconciliation can append confirmed evidence to the local history after expiry without the signed file. It never broadcasts. A confirmed transaction and the latest line observation are separate results. Compare `observedLimitUnits` to `limitUnits`. Only a validated present line yields `lineAuthorized`. Missing, older or inconsistent evidence cannot supply an authorization claim. An independent inspection checks the issuer dependency too.

| Exit | Meaning                                                                                                                                                |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 0    | Successful preparation, verification, preview or matched transaction success. Check the state.                                                         |
| 1    | Invalid input, failed preparation or signature verification, expired artifact at entry, or unknown hash.                                               |
| 2    | Submission stopped before dispatch. Includes source contention, stale evidence and existing lines (`trustline-present` or `trustline-limit-conflict`). |
| 3    | Reserved, blocked on reconciliation, uncertain, pending, reset suspicion or unavailable history. Presence without confirmation is unattributed.        |
| 4    | Confirmed transaction failure. Fee and sequence may have been consumed.                                                                                |

No limit edits, deletion, native lines, pool shares, contract tokens, payments, issuance, sponsorship creation, extra operations, additional signatures or fee bumps are supported. No recovery command is provided.
