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

## SR-002

- Extend version 1 because the new collections are optional. Empty arrays simplify consumers. The original object equality test now checks these defaults too.
- Keep graph checks in core so direct schema users and both commands reject the same invalid references and cycles. A discriminated step union pairs each intent with its configuration. A classic asset only resolves a code and issuer.
- Use adjacency lists and Kahn's algorithm with a minimum scan instead of a heap or graph dependency. At 400 vertices the quadratic bound is manageable. Use Kosaraju's passes to distinguish cyclic groups from blocked nodes. See [limits and cost](RESOURCE_PLANNER.md).
- Normalize portable paths lexically. Filesystem checks require an execution context and would make planning depend on local artifacts.
- Keep JSON free of volatile fields. A silent package runner or the built CLI avoids pnpm banners. Keep the project version at 0.1.0.
- Git attributes use LF with automatic binary detection, explicit WASM protection and CRLF for Windows command files. Existing tracked files already had LF.

## SR-003A

- Preserve blueprint v1 and keep previously known public addresses in a separate strict JSON document. Check decoded member names before using parsed values because JSON.parse silently keeps the last duplicate. A 16 KiB limit accommodates 100 compact mappings.
- Send at most 100 keys in one read after checking Testnet identity. This stays below the [documented 200-key cap](https://developers.stellar.org/docs/data/apis/rpc/api-reference/methods/getLedgerEntries) and provides one observation ledger. Discard the batch on contradictory data.
- Use built-in fetch for raw JSON-RPC with the shared HTTPS endpoint and 8-second timeout. SDK 17.5.0 normalizes omitted or null entries to an empty array and getAccountEntry masks failures. Require explicit entries to confirm absence. Keep SDK checksum, key construction, passphrase and XDR decoding. Preserve bigint balances as decimal stroop strings.
- Empty bindings request zero lookups. Exit 0 allows unbound and deferred rows, 1 covers bad input or wrong network identity, and 2 signals incomplete RPC results. Keep recommendations advisory. No state store, credential handling or provisioning was added.
- Load the adapter on demand to keep offline commands independent of SDK initialization. No dependency or workspace graph changes.
