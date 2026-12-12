# Decisions

## SR-001 — 2026-12-12

- Use a small pnpm workspace and plain TypeScript builds instead of Nx, Turborepo or a bundler: three packages do not need additional orchestration.
- Use Node 24 LTS, ESM and strict NodeNext throughout. TypeScript 5.9.3 fits typescript-eslint 8.75.0's declared peer range (<6.1); the registry's newest TypeScript 7 does not. ESLint 9 was replaced with supported ESLint 10 after its registry deprecation warning.
- Pin pnpm 10.34.10 and direct dependencies, with a generated lockfile. A local pnpm dev dependency permits nested scripts on the owner's Windows machine where native global pnpm is blocked. No global software or security policy was changed.
- Choose Zod and yaml instead of handwritten validation or a permissive YAML loader. Strict objects, no aliases/tags, limited bytes and limited account count reduce ambiguity and resource abuse. Version 1 accepts only Testnet; local network identity and endpoint configuration await a future task.
- Keep parsing/loading in core and network inspection in the adapter; CLI handlers only orchestrate and display results. No generic orchestration abstraction is invented before planning exists.
- Use the official SDK's getNetwork/getHealth methods with an 8-second request timeout and application deadline. Compare the Testnet passphrase before requesting health. Normalize protocol version to text because installed SDK declarations use string while official RPC examples show numbers.
- Use deterministic Vitest mocks plus compiled CLI subprocess tests. Keep live Testnet out of CI. Build and typecheck tests without disabling strictness or skipping library checks.
- Keep all packages private until owner-approved publishing. Preserve existing .vscode settings and leave Git initialization/commits to owner review.

## Authoritative references consulted

- [pnpm installation and Node compatibility](https://pnpm.io/installation)
- [Stellar networks and Testnet endpoint](https://developers.stellar.org/docs/networks)
- [Stellar SDK RPC API](https://stellar.github.io/js-stellar-sdk/reference/network-rpc/)
- [getNetwork RPC response](https://developers.stellar.org/docs/data/apis/rpc/api-reference/methods/getNetwork)
- [YAML document options and alias controls](https://eemeli.org/yaml/)
- [checkout v6](https://github.com/actions/checkout/tree/v6), [setup-node v6](https://github.com/actions/setup-node/tree/v6), [pnpm setup v4](https://github.com/pnpm/action-setup/tree/v4)

Package versions, engines and peer ranges were checked using `npm view`; installed SDK declarations were inspected to verify APIs and timeout units. Final execution results belong in PROJECT_STATUS.md.

## Verification outcome

All local checks passed with 50 deterministic tests. Live Testnet identity and health were verified separately with network permission. Frozen-lockfile installation passed. Initial compiler errors were corrected using SDK types and a YAML visitor object guard; strictness was retained. Hosted CI and Linux/macOS execution remain unverified. No Git initialization, commit, publication or future functionality was authorized or performed.
