# Classic asset identities and trustlines

## What the blueprint means

A [classic credit asset](https://developers.stellar.org/docs/learn/fundamentals/stellar-data-structures/assets) is identified by its exact code and the issuer's classic public address. Version 1 accepts 1–12 ASCII letters or digits. Codes of 1–4 bytes use `credit_alphanum4` and 5–12 use `credit_alphanum12`. Case matters. Two issuers can use the same code. Every credit asset here requires an issuer, including any issued code spelled XLM. Native lumens have no issuer and are outside this reader.

The local asset name is a reference. Defining it or observing an issuer account proves nothing about issuance. Stellar has no generic create-asset operation. Identity resolution has no ledger entry of its own and remains `not-inspected` in the physical summary.

This excerpt from the [payment example](../examples/payment-demo/revive.yaml) omits the separate payment contract.

```yaml
version: 1
project: stellar-payment-demo
network: testnet
accounts:
  - name: admin
  - name: issuer
  - name: customer
assets:
  - name: shopusd
    code: SHOPUSD
    issuer: issuer
trustlines:
  - account: customer
    asset: shopusd
```

The planner orders issuer before asset and both asset and customer before their line. The holder must differ from the issuer. Duplicate resource IDs, duplicate resolved identities, repeated public addresses, unknown references and self-trustlines are rejected. Supply existing public G addresses using [version-one bindings](RESOURCE_BINDINGS.md). Never include signing material.

## Inspect

After building, run the example with the checked-in empty binding map. This exercises the report without contacting the network.

```sh
node apps/cli/dist/index.js inspect examples/payment-demo/revive.yaml --bindings examples/payment-demo/bindings.json --json
```

For an authorized Testnet read, substitute a public bindings file. The RPC service receives serialized account and eligible trustline keys. Omit `--json` for human output. The report follows plan order. Account observations retain their original format.

## How to read the result

| Evidence                                                                 | Report or advice                                                                                                    |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| Missing binding                                                          | `issuer-unbound` or `holder-unbound`, deferred. Both dependencies are visible through the plan and `blockedBy`.     |
| Bound issuer is absent or unknown                                        | Asset reason `issuer-absent` or `issuer-unknown`. No ready asset dependency.                                        |
| Holder absent or unknown, or issuer unknown                              | Skip the line read. Report the dependency reason.                                                                   |
| Holder present but issuer absent                                         | Inspect the physical line. Even a present authorized orphan remains `blocked-dependency`.                           |
| Matching line missing from a fully validated batch                       | `absent`. Recommend provisioning only with ready prerequisites.                                                     |
| Present with full authorization and ready dependencies                   | `keep` for existence and authorization only.                                                                        |
| Present with no authorization or permission only to maintain liabilities | `review-authorization` when dependencies are ready.                                                                 |
| Different account and line ledger numbers                                | `unknown` with `ledger-mismatch`, line height and `observedState`. No combined recommendation to keep or provision. |
| Unavailable, malformed or conflicting response                           | `unknown` with a bounded failure reason. Never infer absence.                                                       |

The `flags` bit mask reports full authorization (1), permission only to maintain liabilities (2) and clawback enabled (4). Bits 1 and 2 cannot both be set. Unknown bits are rejected. A line can exist without full authorization. Even full authorization does not guarantee capacity for a transfer.

Balance, limit and buying and selling liabilities are exact decimal **integer strings** in ten-millionths of the asset. For example, `10000000` means one unit. The limit is the observed ledger ceiling. Version 1 has no desired trustline limit, so no comparison, default target or limit compliance result is provided. The reader checks nonnegative amounts, positive limits and liability bounds. Without a liabilities extension, both liabilities are zero.

## Evidence and boundaries

Each nonempty batch verifies Testnet with `getNetwork` before [getLedgerEntries](https://developers.stellar.org/docs/data/apis/rpc/api-reference/methods/getLedgerEntries). The project caps each batch at 100 keys, each exchange at eight seconds and ledger responses at 512 KiB. There is at most one account batch and one line batch. Separate requests cannot prove an atomic snapshot. A corrupt line batch leaves the earlier account evidence intact. The reader checks canonical XDR, entry type, embedded holder and asset, unique requested keys and `lastModifiedLedgerSeq` against the observed `ledger`. Only an explicit valid entries array establishes absence.

Sponsorship belongs to the enclosing `LedgerEntry.ext`. The SDK 17.5.0 raw result type omits it, but the [Stellar RPC implementation](https://github.com/stellar/stellar-rpc/blob/main/cmd/stellar-rpc/internal/methods/get_ledger_entries.go) can return a separate `extXdr`. The reader accepts only canonical extensions. It reports `sponsored` with a sponsor, `unsponsored` for an explicit empty extension or null sponsor, and `unavailable` for omission. Malformed extensions make the batch unknown. See the [ledger definitions](https://github.com/stellar/stellar-xdr/blob/master/Stellar-ledger-entries.x).

[Exit codes](RESOURCE_INSPECTION.md#cli-contract) remain unchanged. Inspection never signs, simulates, submits, changes limits or authorization, or touches transaction reservations. Native asset lines, pool shares and Soroban token logic remain unsupported. See [contract inspection](CONTRACT_INSPECTION.md) for WASM-backed resources. [Guarded ChangeTrust](TRUSTLINE_CREATION.md) is a separate workflow for an absent line with an explicitly chosen positive limit. It repeats the reads and requires external signing and separate authorization.
