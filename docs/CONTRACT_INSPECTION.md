# Read-only contract inspection

Version-one blueprints still use name, deployer and WASM path. For `inspect` and [environment observations](ENVIRONMENT_RECOVERY.md), add an optional contracts object to [public bindings](RESOURCE_BINDINGS.md). Replace the placeholder with an existing Testnet contract C address. The example placeholder deliberately fails validation until replaced.

```json
{
  "version": 1,
  "project": "stellar-payment-demo",
  "network": "testnet",
  "accounts": {},
  "contracts": { "payment": "<public Testnet contract address>" }
}
```

```sh
node apps/cli/dist/index.js inspect examples/payment-demo/revive.yaml --bindings PUBLIC_BINDINGS_FILE --json
```

Account-only documents work unchanged. Use those for existing transaction and provisioning commands. Contract names must be declared and addresses unique. The SDK checks StrKey type and checksum. The 16 KiB limit includes both maps. Omitted contract mappings yield `not-inspected` with `contract-unbound` and no contract requests.

## Evidence

The adapter verifies the Testnet passphrase before each [getLedgerEntries](https://developers.stellar.org/docs/data/apis/rpc/api-reference/methods/getLedgerEntries) call. It asks for one persistent contract-instance key, then one code key if the executable is WASM. The endpoint learns public addresses and code hashes. No invocation, simulation, signing, funding, transaction, journal, restoration or TTL extension occurs. Requests retain the 8-second abort deadline, fixed endpoint, no redirects, strict JSON and 512 KiB streamed response cap. The contract loop has a shared 32-second RPC budget. One key per request accommodates 256 KiB of code plus base64 and envelope overhead. Larger entries give incomplete evidence.

Every response must identify the requested key and encode canonical XDR. The instance must bind the requested contract, instance key and persistent durability. The embedded code hash, requested hash and SHA-256 of the returned module must agree. The adapter validates module structure. It discards code bytes and instance storage from reports. Core checks typed evidence and preserves ledger, last modification and optional live-through ledger separately for each entry. A null TTL means unavailable. An earlier live-through ledger than the observation is contradictory. Active absence leaves archival history unknown.

| Result                             | Interpretation                                                                               |
| ---------------------------------- | -------------------------------------------------------------------------------------------- |
| no-active-instance                 | Valid empty response. The address may have existed earlier.                                  |
| unsupported-executable             | Instance exists with a Stellar Asset Contract or another unsupported executable.             |
| no-active-code                     | Instance observed, code absent from the active response.                                     |
| artifact-unavailable               | Code verified, local comparison unavailable.                                                 |
| code-match / code-different        | Observed bytes agree or disagree with the local digest.                                      |
| ledger-mismatch                    | Different observed heights for deployer, instance or code. Inspect individual evidence only. |
| RPC, network or validation failure | Unknown. An observed instance can remain visible when code retrieval fails.                  |

See [exit codes](RESOURCE_INSPECTION.md#cli-contract). A valid observation can have a mismatch or missing build even with exit 0. Inspect the reason and blocked dependencies. Deployer state is observed separately and proves neither authority nor attribution. Even matching code at a common height leaves application state unverified. Contract dependencies remain blocked pending independent state verification. Separate requests never form an atomic snapshot. There is no SR-006 executor here.
