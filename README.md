# StellarRevive

Explore the [local website and onboarding guide](docs/WEBSITE.md). After frozen installation, `pnpm web` opens access to the public-facing tour and the actual synthetic dashboard on loopback. No wallet or blockchain connection is needed.

Open the [visual recovery dashboard](docs/DASHBOARD.md) to explore synthetic Testnet resources, compare observations and trace dependency blockers. Open Recovery Plan for advisory steps or try the guided multi-resource example in Recovery Lab. Playback uses recorded synthetic evidence and performs no transactions. After a workspace build, run `node node_modules/pnpm/bin/pnpm.cjs --filter @stellar-revive/dashboard dev`.

Try the [offline recovery lifecycle](docs/RECOVERY_LIFECYCLE.md) after building with `node examples/recovery-lifecycle/demo.mjs multi`. Use `recover-verify` to compare baseline, disrupted and final checkpoints without executing actions.

**Reset the network, not your progress.**

StellarRevive is an Apache-2.0 project owned by Suman Pradhan. Its intended direction is declarative blockchain environment provisioning, deployment, testing and recovery, starting with Stellar and Soroban.

StellarRevive validates and orders accounts, classic assets, trustlines and contract definitions offline. `inspect` reads Testnet accounts and [classic trustlines](docs/ASSETS_AND_TRUSTLINES.md), resolves asset identities and reports advisory recommendations. `doctor` checks Testnet connectivity. The [single-account command](docs/ACCOUNT_PROVISIONING.md) defaults to preview and requires explicit authorization for Testnet funding.

On December 14, 2026, the owner [verified SR-003B on Stellar Testnet](docs/VERIFICATION.md#owner-verification-on-december-14-2026). One funding request was acknowledged. A later ledger showed the account present, and a second authorized execution sent zero additional requests. The owner confirmed both hosted checks passed and PR #1 merged. General execution, local networks, automatic recovery and live dashboard integration remain planned. Mainnet is prohibited.

SR-004A adds [unsigned Testnet CreateAccount preparation and offline signature verification](docs/TRANSACTION_SIGNING.md). The owner confirmed all six hosted checks passed and PR #2 merged at `6ac29f0`.

SR-004B adds [guarded account creation](docs/ACCOUNT_CREATION.md). `submit-transaction` defaults to a read-only preview. Explicit approval and the reviewed hash can enable a real Testnet write. `reconcile-transaction` uses a [durable local journal](docs/TRANSACTION_ATTEMPTS.md) to check a hash without resubmitting. The owner verified external signing and preview. PR #3 merged at `2b60d80`. Guarded issuer execution stopped before dispatch with zero requests. [R1 diagnostics and read-only checks](docs/ACCOUNT_CREATION.md#r1-diagnostics) preserve the source lock.

SR-004C adds [guarded ChangeTrust](docs/TRUSTLINE_CREATION.md) for one missing classic trustline. The holder sets an explicit positive limit and needs enough XLM for an additional reserve. The issuer may still need to grant authorization. Both operations share one source journal. Inspection, preparation, signature verification, guarded execution and reconciliation have controlled test coverage. Live ChangeTrust and successful guarded Testnet submission remain unverified.

## Compare two environments offline

Use `checkpoint` to record public Testnet evidence, `diff` to see what changed and `recover-plan` to review dependencies without sending transactions. After setup and build, run `node examples/recovery/demo.mjs simulated-reset` for a wallet-free walkthrough. See [checkpoints and recovery reviews](docs/ENVIRONMENT_RECOVERY.md) for all eight scenarios, file safety and command examples.

## Check a build offline

Use [`ci-check`](docs/CI_INTEGRATION.md) to compare two validated checkpoints without contacting Stellar. Strict mode exits 2 when an operator needs to review the environment. Advisory mode keeps the same findings and permits the pipeline to continue. After building, run `node examples/ci/demo.mjs` to try both policies with synthetic data.

## Setup

Use Node.js 24 LTS and pnpm **10.34.10**. With pnpm available:

```sh
pnpm install --frozen-lockfile
pnpm revive --help
pnpm revive --version
pnpm revive validate examples/minimal/revive.yaml
pnpm revive plan examples/payment-demo/revive.yaml
pnpm --silent revive plan examples/payment-demo/revive.yaml --json
pnpm revive doctor --network testnet
```

If pnpm is missing, install a workspace-local runner without changing global software:

```sh
npm install --prefix .tools --no-package-lock --no-save pnpm@10.34.10
node .tools/node_modules/pnpm/bin/pnpm.cjs install --frozen-lockfile
```

Then replace `pnpm` in any command with `node node_modules/pnpm/bin/pnpm.cjs`. This also works in this Windows environment, where the global native pnpm executable is blocked by Device Guard. No system policy changes are needed. Node installation, if required, is an owner action: use the Node.js 24 LTS installer from <https://nodejs.org/en/download>.

## Development

```sh
pnpm install
pnpm lint
pnpm format:check
pnpm typecheck
pnpm test
pnpm build
pnpm revive --help
```

`pnpm format` applies formatting. Build uses plain TypeScript in workspace dependency order. `revive` builds before running, so a fresh checkout needs no manual compilation step. Unit tests use controlled responses and do not contact Stellar. `doctor` is a separate real network operation; failures exit nonzero. Each RPC request has an 8-second timeout (up to two sequential requests).

## Inspect accounts and classic trustlines

After building, try the empty public bindings example.

```sh
node apps/cli/dist/index.js inspect examples/payment-demo/revive.yaml --bindings examples/payment-demo/bindings.json
node apps/cli/dist/index.js inspect examples/payment-demo/revive.yaml --bindings examples/payment-demo/bindings.json --json
```

An empty map skips RPC and leaves account identities unknown. For live reads, supply an existing classic public address in a separate [bindings file](docs/RESOURCE_BINDINGS.md). See [inspection and exit codes](docs/RESOURCE_INSPECTION.md) and [reconciliation](docs/RECONCILIATION.md). No recommendation performs a write.

## Preview one account

After building, try this safe example. Its empty bindings produce `blocked-unbound` and exit 2 without RPC or funding.

```sh
node apps/cli/dist/index.js provision-account examples/payment-demo/revive.yaml --bindings examples/payment-demo/bindings.json --account admin --json
```

Only the explicit `--confirm-testnet-funding` option enables a request. Use a disposable owner-controlled Testnet identity. Read the [owner procedure and recovery steps](docs/ACCOUNT_PROVISIONING.md) before execution. Keep the same working directory and preserve its ignored `.revive/` records.

## Soroban development

SR-005 adds [a payment-record sample](docs/SOROBAN_CONTRACTS.md), [offline WASM inspection](docs/WASM_ARTIFACTS.md) and [read-only Testnet contract inspection](docs/CONTRACT_INSPECTION.md). Records are attestations without token transfers or custody. The hosted payment job passed on PR #6 and merged main.

SR-006A/B adds [Testnet deployment planning and unsigned preparation](docs/DEPLOYMENT_PREPARATION.md) for the reviewed payment WASM. Use `plan-deployment` offline, `inspect-deployment` for read-only evidence, `prepare-deployment` for simulation and `verify-deployment` for offline external signature checks. SR-006C adds [signed deployment preview and reconciliation](docs/DEPLOYMENT_EXECUTION.md) with `submit-deployment` and `reconcile-deployment`. Live deployment is disabled pending host verification and review. No direct contract call is available.

After building the CLI and placing the release WASM as described in the sample guide, run the following from the repository root.

```sh
node apps/cli/dist/index.js inspect-artifact examples/payment-demo/revive.yaml --contract payment --json
```

SR-006D adds [isolated host probes](docs/SOROBAN_HOST_INTEROPERABILITY.md) for protocols 27 and 30. R3 rejected all four production previews. R5 passed all four production and four experimental comparisons. [Private RPC verification](docs/SOROBAN_RPC_INTEROPERABILITY.md) confirmed unsigned upload estimates on both protocols. Positive RPC creation remains unverified and live deployment remains disabled.

## Blueprint version 1

See [the minimal example](examples/minimal/revive.yaml). Required fields are `version: 1`, `project`, `network: testnet`, and `accounts` (1–100 entries). Names are 1–63 lowercase letters/digits separated by single hyphens, beginning with a letter. Account names must be unique. Unknown fields, private-key fields, duplicate YAML keys, multiple documents, aliases and explicit tags are rejected. Files are limited to 64 KiB.

See the [blueprint reference](docs/BLUEPRINT_REFERENCE.md) for optional collections and the [planner guide](docs/RESOURCE_PLANNER.md) for ordering, limits and machine output. After building, use `node apps/cli/dist/index.js plan examples/payment-demo/revive.yaml --json` to avoid package-manager banners.

## Read the code

1. `packages/core/src/index.ts` turns YAML text into validated, typed configuration. This is the reusable rulebook; the CLI does not duplicate it.
2. `packages/stellar-adapter/src/index.ts` asks the official Stellar SDK for network identity and node health. It rejects a different network before checking health.
3. `apps/cli/src/cli.ts` connects command-line arguments to those two packages and converts errors into exit codes.
4. `apps/cli/src/index.ts` is the executable entry point; package metadata supplies the version.
5. The adjacent `*.test.ts` files show accepted inputs and failure behavior.

See [project status](docs/PROJECT_STATUS.md), [architecture](docs/ARCHITECTURE.md), [decisions](docs/DECISIONS.md), [contributing](CONTRIBUTING.md), and [security](SECURITY.md). No release has been published.

## Static website release

For a local root-hosted preview, run `pnpm pages:build` and `pnpm pages:preview`. See the [static release guide](docs/DEPLOYMENT.md) before considering publication.
