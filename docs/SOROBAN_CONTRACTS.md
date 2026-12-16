# Developing the payment record contract

Soroban runs WebAssembly contracts on Stellar. Each instance has an address, executable and storage. This sample lets a developer rebuild a small application with configuration, authorization, receipts and events. It records attestations only. There are no asset transfers, payment settlement, balances held in custody or claims that money changed hands.

## State and authority

Read [the contract](../contracts/payment/src/lib.rs) alongside its [native tests](../contracts/payment/src/test.rs).

| Call                             | Behavior                                                                                                                                                                               |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `__constructor(admin, amount)`   | Initializes once with administrator authorization, a positive i128 amount and zero count.                                                                                              |
| `admin()`, `amount()`, `count()` | Read the instance configuration and u64 count.                                                                                                                                         |
| `configure(amount)`              | Requires the stored admin's authorization. Emits Configured. Earlier receipts keep their amounts.                                                                                      |
| `record(id, payer, amount)`      | Requires admin and payer authorization for the invocation, once if they coincide. The amount must equal the current positive configuration. Emits Recorded with the u64 ID as a topic. |
| `lookup(id)`                     | Returns the stored payer and amount or None for a missing record.                                                                                                                      |

The amount is an integer in application-defined units. Each ID is unique within this instance. Each successful call writes one persistent receipt and increments the instance counter with checked arithmetic. Authorization failures come from the host. Contract errors are Initialized (1), InvalidAmount (2), Duplicate (3), Overflow (4) and MissingConfig (5). Calls never scan receipts. The aggregate history can grow with authorized calls. Treat receipt and event data as public.

The instance stores admin, amount and count. Persistent records, the instance and the shared code can expire separately. Archived persistent data may need restoration before a call can use it. Missing active evidence never authorizes ID reuse. There is no archive recovery, TTL extension, upgrade hook or privileged override here.

## Reproduce on an approved build host

Use Rust 1.92.0 with rustfmt, Clippy and `wasm32v1-none`, [Soroban SDK 27.0.6](https://github.com/stellar/rs-soroban-sdk/tree/v27.0.6) and [Stellar CLI 27.1.0](https://github.com/stellar/stellar-cli/releases/tag/v27.1.0). Rust exceeds the SDK's 1.91 minimum. The SDK and CLI share the protocol 27 generation and the sample uses the stable interface, prerelease 0. This does not establish the current Testnet protocol. The older 25.1.0 candidate was dropped after [SDK advisory review](https://github.com/stellar/rs-soroban-sdk/security/advisories).

The lock follows the [official example registry graph](https://github.com/stellar/soroban-examples/blob/13b9f51d184aabde23dec820e44eed056cf9690f/hello_world/Cargo.lock), with a renamed local package. The two dependency declarations use the same SDK and testutils feature set. Cargo must still confirm the lock. Keep JavaScript and Rust resolution separate.

On an approved Linux host with those tools and the frozen pnpm workspace installed, run from the repository root in a clean checkout.

```sh
cd contracts
rustc --version
stellar --version
cargo fetch --locked
cargo fmt --all --check
cargo clippy --workspace --all-targets --locked -- -D warnings
cargo test --workspace --locked
stellar contract build --locked
wasm=target/wasm32v1-none/release/payment.wasm
stellar contract info interface --wasm "$wasm" --output json
git diff --exit-code -- Cargo.lock
install -Dm644 "$wasm" ../examples/payment-demo/contracts/payment.wasm
cd ..
node node_modules/pnpm/bin/pnpm.cjs build
node apps/cli/dist/index.js inspect-artifact examples/payment-demo/revive.yaml --contract payment --json > examples/payment-demo/contracts/inspection.json
sha256sum examples/payment-demo/contracts/payment.wasm
SR_VERIFY_PAYMENT_BUILD=1 node node_modules/pnpm/bin/pnpm.cjs exec vitest run packages/core/artifact.test.ts packages/stellar-adapter/contracts.test.ts
```

Use the [CLI build pipeline](https://github.com/stellar/stellar-cli/blob/v27.1.0/cmd/soroban-cli/src/commands/contract/build.rs) for release targeting and specification postprocessing. Plain Cargo output alone is insufficient evidence. The release profile uses checked overflow, one codegen unit, LTO, size optimization and abort on panic. The [hosted workflow](../.github/workflows/contracts.yml) checks the Linux CLI archive digest before extraction. It should retain the WASM, JSON inspection and SHA256SUMS for seven days. Check run identity and provenance separately. Byte-for-byte reproducibility has not been demonstrated.

The Windows review environment lacks Rust and a usable Stellar CLI. Respect Application Control. Use the hosted job when local tools are unavailable. A passing native test run alone cannot establish compatibility of compiled WASM. Review the real interface and exports and compare both hashes. See [artifact validation](WASM_ARTIFACTS.md) and [contract observation](CONTRACT_INSPECTION.md).
