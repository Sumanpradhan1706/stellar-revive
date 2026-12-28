# Project status

PR #14 merged SR-010D/E/F at `33aed1b` with five successful PR jobs and five successful merged-main jobs. The [SR-011 website](WEBSITE.md) is a local development proposal pending review. No public deployment is claimed.

SR-010D/E/F extends the [visual recovery dashboard](DASHBOARD.md) with comparison, advisory plans and synthetic playback. PR #13 merged SR-010A/B/C at `455fe29`. All five PR jobs and five main jobs passed for that baseline. The later PR #14 checks cover the extension.

SR-010A/B/C introduced the dashboard. PR #12 merged SR-009 at `4db349a`. All five PR jobs and five main jobs passed. These results cover the baseline. Live recovery remains deferred.

SR-009A/B/C/D added [offline recovery verification and synthetic simulation](RECOVERY_LIFECYCLE.md). PR #11 merged SR-008 at `c5f52b2`. Five PR jobs and five main push jobs passed. Live recovery remains deferred.

SR-008A/B/C/D added [offline CI reporting](CI_INTEGRATION.md). The workflow example is inactive. PR #10 merged SR-007 at `6bbecc8`. Five PR jobs and five main push jobs succeeded. Earlier Windows runs failed five fixture cases before R3 qualified canonical temporary workspaces. Short aliases reproduced those failures locally. The historical runner paths remain unknown.

SR-007A/B/C added [environment checkpointing, comparison and advisory recovery planning](ENVIRONMENT_RECOVERY.md). PR #9 merged at `bf1c0c9`. All five PR jobs and five merged-main jobs passed, including native interoperability with compiled wrapper checks. These results cover the baseline only. The new commands have controlled offline coverage. Live capture, automatic recovery and transaction application remain unverified or deferred.

SR-006D adds [isolated host probes](SOROBAN_HOST_INTEROPERABILITY.md) from PR #8 merge `32b3aa2`. Both Rust graphs resolve. Windows Application Control blocked generated build scripts. R2 verified host execution on protocols 27 and 30. Production preview rejected all four resource differences. R3 verified both hosts on Linux. Four isolated Option B previews passed and all four released previews failed closed. [R4A/B](SOROBAN_RPC_INTEROPERABILITY.md) verified private unsigned RPC upload estimates on both protocols. [R5](DEPLOYMENT_PREPARATION.md#sr-006d-r5) changes local resource selection and preserves exact signed preview. The R5 native run passed four production and four experimental comparisons with the source CLI wrapper. Compiled CLI replay passed locally under controlled conditions. Hosted compiled verification was pending at that stage. Positive RPC creation remains unverified. The [R4C workflow template](RPC_APPLICATION_PROPOSAL.md) is inactive until independent human review is enforced. R4C-2 genuine private application remains deferred. Deployment remains disabled.

SR-006C starts at PR #7 merge `a21bc50`. The [baseline checks](VERIFICATION.md#sr-006c) cover SR-006A/B only.

SR-006A/B starts at PR #6 merge `d920f6a`. Its four PR jobs and all four merged-main jobs passed. R1 verified Testnet protocol 30 and a canonical ledger header using SDK 17.5.0. At that stage real-host deployment simulation was unverified.

SR-005 starts from PR #4 merge `77b89fb`. All nine [SR-004C jobs passed](VERIFICATION.md#sr-005).

SR-004C started at PR #3 merge `2b60d80`. All nine [feature, pull request and merged main jobs](VERIFICATION.md#sr-004c-1) passed.

SR-004B started at `6ac29f0` on `feat/sr-004b-account-creation`. The owner confirmed SR-004A feature commit `6b5ac16` passed all six hosted push and pull request checks and merged through PR #2. SR-003B previously merged through PR #1.

## Completed and verified

- The owner verified live Testnet connectivity, account inspection, preparation, external signing, cryptographic verification and preview. Guarded issuer execution stopped before dispatch with zero requests. The customer was created externally.
- SR-004B passed [controlled CLI, journal, concurrency and reconciliation checks](VERIFICATION.md#sr-004b-controlled-verification). No account was created on Testnet during these checks.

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

- SR-004C live trustline inspection, external ChangeTrust signer interoperability and live ChangeTrust execution remain unverified. Successful SR-004B guarded live submission remains unverified. Successful dispatch, confirmation and transaction reconciliation have controlled evidence only.
- Linux/macOS runtime behavior has not been locally verified.

## In progress

- SR-004C combines [inspection](ASSETS_AND_TRUSTLINES.md), [ChangeTrust preparation, signature verification and guarded submission](TRUSTLINE_CREATION.md). Controlled verification covers the shared engine. PR #4 merged.
- [SR-006A/B](DEPLOYMENT_PREPARATION.md) covers payment planning, read-only readiness, simulated preparation and offline verification. PR #7 merged. [SR-006C](DEPLOYMENT_EXECUTION.md) adds preview, controlled execution and reconciliation. Positive RPC creation, transaction application and independent integration review remain outstanding.

## Planned

- A future live demonstration requires a separate owner decision and fresh evidence. Reset recovery remains planned.
- Local networks, recovery, enabling live guarded Soroban deployment and live dashboard integration remain planned.

## Blocked

- Hosted SR-005 payment verification passed. Detailed feature-job logs required additional GitHub access, so the native test total remains unavailable.

- The historical issuer attempt stopped before dispatch with zero requests and an unknown cause. The source stays reserved. R2 [closure](PRE_DISPATCH_CLOSURE.md) is deferred, unimplemented and unverified.

- Global pnpm is blocked by Device Guard. Use the verified local runner: `node node_modules/pnpm/bin/pnpm.cjs <command>`.

See [verification commands](VERIFICATION.md) for exact installation/check invocations and corrected intermediate failures.
