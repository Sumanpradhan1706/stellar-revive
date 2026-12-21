# Contributing

Discuss scope and architecture changes with Suman Pradhan before implementation. Read AGENTS.md and docs/DECISIONS.md. Use Node.js 24 and the pinned pnpm version; install with `pnpm install --frozen-lockfile`.

Keep changes focused, add meaningful deterministic tests, and update documentation. Run `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm test`, and `pnpm build`. Run live `pnpm revive doctor --network testnet` separately and report the real result. Do not add credentials or Mainnet operations.

Describe the concrete problem, resulting behavior, and actual validation in proposed changes. Owner approval is required before commits, pushes, publishing or deployments by agents. Contributions are under Apache-2.0. Do useful maintenance; never manufacture activity for bounty programs.

## Contract changes

Follow the [pinned development guide](docs/SOROBAN_CONTRACTS.md). Keep Cargo.lock under review, use locked commands and run the compiled-artifact integration check on an approved host. Preserve the three-platform TypeScript job. Declare missing toolchains explicitly and wait for the separate Soroban workflow before claiming verification. Keep generated WASM, test snapshots and build directories out of Git.
