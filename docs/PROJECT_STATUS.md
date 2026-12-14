# Project status

SR-004A started at `8c8d93d` on `feat/sr-004a-secure-transactions`. The owner confirmed SR-003B passed feature and pull request CI and merged through PR #1.

## Completed and verified

- The owner [verified SR-004A on December 15, 2026](VERIFICATION.md#owner-verification-on-december-15-2026). Both new CLI commands passed verification, along with all 259 tests across 12 files and all 36 tests in the isolated transaction run.

- For SR-003B, the owner independently passed lint, formatting, strict type checking, compilation of all three packages and 223 controlled tests in 11 files.
- The [owner's live Testnet demonstration](VERIFICATION.md#owner-verification-on-december-14-2026) recorded one acknowledged request, then account presence at ledger 6242419 with 100000000000 stroops. A separate read-only inspection recommended `keep`. Both the repeat preview and repeat authorized execution reported `already-present` with zero requests.

- SR-003A public bindings, read-only classic account lookup, dependency-aware reconciliation and CLI reports passed local checks. All 160 tests passed, including the 105 baseline cases. A separate live Testnet adapter check found the documented example account at ledger 6211797. See [evidence](VERIFICATION.md).

- SR-002 adds offline dependency validation and deterministic human and JSON plans for four resource types. Both examples passed. Direct JSON parsed successfully. All 105 tests passed (50 original and 55 new), with zero failures or skips. Lint, formatting, type checking and build passed.

### Historical SR-001 verification

- Three-package workspace, pinned pnpm 10.34.10, installation and frozen-lockfile reinstallation.
- Strict blueprint validation, bounded file loading, typed output and Mainnet rejection.
- CLI help, version 0.1.0, example validation, missing-file errors and nonzero error exits.
- Read-only adapter with identity checks, health reporting, bounded timeouts and distinct failure categories.
- Lint, formatting, strict type checking and build passed. **50 tests passed; 0 failed; 0 skipped**, across 3 files. Unit tests use mocked responses and make no live RPC requests.
- Separate live doctor succeeded with network permission: expected Testnet identity, protocol 30, healthy, latest ledger 6199128, oldest ledger 6078169, retention window 120960. This is a point-in-time observation.
- Production-only and full dependency audits reported no known vulnerabilities. Source review and pattern scanning found no credentials, signing or transaction submission calls. This is not a comprehensive security audit.
- Required documentation, Apache-2.0 license and safe example exist. Existing .vscode settings were preserved.

## Implemented but not verified

- SR-004A hosted CI, live RPC interoperability and compatibility with an actual external signer remain unverified.
- Linux/macOS runtime behavior has not been locally verified.

## In progress

- Independent static source review approved SR-004A for pull request creation within its controlled Testnet-only scope.

## Planned

- Live submission remains unverified and outside SR-004A. SR-004B requires separate approval for submission authorization, durable attempt records and source sequence coordination.
- Local networks, recovery, Soroban support and a dashboard remain planned.

## Blocked

- Global pnpm is blocked by Device Guard. Use the verified local runner: `node node_modules/pnpm/bin/pnpm.cjs <command>`.

See [verification commands](VERIFICATION.md) for exact installation/check invocations and corrected intermediate failures.
