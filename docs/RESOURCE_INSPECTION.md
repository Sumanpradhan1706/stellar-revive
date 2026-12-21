# Read-only Testnet inspection

Build once with `pnpm build`. Run either command from the workspace root.

```sh
node apps/cli/dist/index.js inspect examples/payment-demo/revive.yaml --bindings examples/payment-demo/bindings.json
node apps/cli/dist/index.js inspect examples/payment-demo/revive.yaml --bindings examples/payment-demo/bindings.json --json
```

The [empty bindings](RESOURCE_BINDINGS.md) example requires no network. It produces three unknown accounts and three deferred resources. For classic resources alone, the adapter performs at most four sequential HTTPS POSTs, each with an 8-second abort deadline and redirects disabled.

1. Check [the official Testnet endpoint and passphrase](https://developers.stellar.org/docs/networks) with getNetwork. Mismatch stops all ledger reads.
2. Build classic account keys with the installed Stellar SDK. Send one [getLedgerEntries](https://developers.stellar.org/docs/data/apis/rpc/api-reference/methods/getLedgerEntries) query for up to 100 unique bound accounts. The documented limit is 200. Match by serialized key, independent of order.
3. Validate the JSON-RPC envelope, ledger, entries array and modification sequences. Decode the returned XDR with the SDK. Check the account variant, canonical encoding, embedded account ID and nonnegative integer balance. Reject unexpected or duplicate keys. A corrupt batch leaves all its bound accounts unknown.
4. For eligible [trustlines](ASSETS_AND_TRUSTLINES.md), repeat Testnet identity validation and request up to 100 trustline keys. Reject contradictory data and keep the two batch heights separate. A ledger mismatch produces exit 2.

A successful lookup is a point-in-time RPC observation. Native balance is a decimal string of integer stroops. Account existence does not establish spendable balance, control or readiness for future operations.

| State         | Reason                      | Meaning                                                                 |
| ------------- | --------------------------- | ----------------------------------------------------------------------- |
| present       | account-found               | Matching account key and data                                           |
| absent        | account-not-found           | Key absent from a fully validated result with an explicit entries array |
| unknown       | identity-unbound            | No public mapping supplied                                              |
| unknown       | rpc-timeout                 | Request deadline exceeded                                               |
| unknown       | rpc-unavailable             | Transport, HTTP or RPC error                                            |
| unknown       | invalid-rpc-response        | Missing or invalid evidence, including omitted or null entries          |
| unknown       | network-identity-mismatch   | Endpoint reported a different passphrase                                |
| unknown       | observation-missing         | No observation supplied to reconciliation                               |
| not-inspected | resource-type-not-supported | Unavailable reader                                                      |

Optional [contract observations](CONTRACT_INSPECTION.md) add up to four requests per bound contract under a shared 32-second contract budget. Unbound contracts are deferred. A mismatch in contract ledger heights gives incomplete evidence.

See [classic line states and advice](ASSETS_AND_TRUSTLINES.md) for identity resolution, authorization and dependency reasons.

## CLI contract

JSON mode writes one report plus a newline to stdout when available. Use the direct compiled CLI to avoid pnpm banners. Diagnostics go to stderr. See [reconciliation](RECONCILIATION.md) for report fields.

| Exit | Meaning                                                                                                                                         |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| 0    | All requested reads completed, including a valid empty selection. Unbound identities, confirmed absences and unsupported types can still occur. |
| 1    | Invalid command or input (no report), or identity mismatch (unknown report and diagnostic).                                                     |
| 2    | Incomplete bound lookup, including timeout, unavailable RPC or invalid data. A report and diagnostic are returned.                              |

Automations should check both exit status and individual recommendations. An empty selection never verifies network identity. Offline plan and validate commands do not load the Stellar adapter.
