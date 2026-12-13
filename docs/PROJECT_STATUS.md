# Project status

SR-003A is ready for owner review on Windows at baseline 2641479. Changes remain uncommitted on `feat/sr-003a-resource-inspection`.

## Completed and verified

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

- Confirmed absence and RPC failure handling were tested with controlled responses only. The live run used one public address through the adapter.

- GitHub Actions is configured for Ubuntu, Windows and macOS, with frozen installation and all checks. No hosted workflow has run; hosted results remain unknown.
- Linux/macOS runtime behavior has not been locally verified.

## In progress

- None. Awaiting Suman's review; no further scope has started.

## Planned

- SR-003B test identity management and provisioning, local networks, recovery, Soroban support and dashboard. Offline planning does not verify chain state or artifacts.

## Blocked

- Global pnpm is blocked by Device Guard. Use the verified local runner: `node node_modules/pnpm/bin/pnpm.cjs <command>`.

See [verification commands](VERIFICATION.md) for exact installation/check invocations and corrected intermediate failures.
