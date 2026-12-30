# Offline verification

For the [website](WEBSITE.md), run `pnpm web:test`, `pnpm web:build` and `pnpm web:preview`. Check the four primary destinations, hash navigation, clipboard denial and mobile focus. Confirm no remote application traffic and verify that the dashboard loads only on request. Check both projection pins. Automated samples cannot certify accessibility.

## SR-010 dashboard

Follow [the dashboard verification steps](DASHBOARD.md#verification) for parity, interaction and browser checks. The synthetic viewer adds no live qualification.

## SR-009 local lifecycle checks

After building, run `node node_modules/pnpm/bin/pnpm.cjs exec vitest run apps/cli/environment.test.ts packages/stellar-adapter/environment.test.ts -t SR009` and `node examples/recovery-lifecycle/demo.mjs`. Check [multi and false-success](RECOVERY_LIFECYCLE.md) for six synthetic objectives with strict attention and a rejected apparent success respectively. SR-008 subsequently passed the five PR #11 jobs and five merged-main jobs. The example workflow remains inactive.

## SR-008 assessment checks

After building, run `node node_modules/pnpm/bin/pnpm.cjs exec vitest run apps/cli/environment.test.ts packages/stellar-adapter/environment.test.ts -t SR008` and `node examples/ci/demo.mjs`. The [CI example](CI_INTEGRATION.md) should return exit 2 for strict missing-holder and 0 for advisory with the same attention status. Test invalid inputs with both policies. Compare `node examples/recovery/demo.mjs` with the original eight scenarios. Workflow adoption remains deferred.

The SR-007 baseline passed all five jobs on [PR #10](https://github.com/Sumanpradhan1706/stellar-revive/pull/10) and all five on merged main. Earlier Windows failures reproduced locally under a short temporary path. Hosted path diagnostics remain unverified.

# SR-007A/B/C-R1 controlled verification

The [Core API boundary](ENVIRONMENT_RECOVERY.md#core-api-integrity) adds 23 direct integrity tests and one CLI regression to the original 731. The direct tests exercise both arguments to comparison and planning, including forged summaries with new checksums, cloned inputs, immutable evidence, non-atomic reads and contradictory contract observations at a single height. The CLI regression checks both file positions and both offline commands. Run the full local suite and the eight-scenario demonstration below. These checks use synthetic data.

# SR-007A/B/C controlled verification

The [PR #9](https://github.com/Sumanpradhan1706/stellar-revive/pull/9) baseline passed five pull-request jobs and five main push jobs at merge `bf1c0c9`. Locally the default suite passed 731 tests including 681 prior regressions. The 50 additions comprise 18 checkpoint tests, seven comparison tests, nine planning tests, 15 CLI and file tests and one adapter RPC mock. Focused runs overlap. Run `node node_modules/pnpm/bin/pnpm.cjs test` and the [compiled offline demonstration](ENVIRONMENT_RECOVERY.md). No live Stellar verification or hosted run for this local change is claimed.

# SR-006D-R1

The Windows default suite passed 605 cases across 20 files, preserving 585 and adding [20 controlled regressions](../packages/stellar-adapter/host-evidence.test.ts). They exercise structured host error attribution and full unsigned request binding. Two runs with missing executables recorded independent failures for both protocols and isolated stale evidence. Frozen Cargo metadata and formatting passed. Application Control error 4551 blocked native builds, tests and Clippy. [Pinned source expectations](SOROBAN_HOST_INTEROPERABILITY.md#r1-failure-attribution) await Linux execution. No real host, Core or RPC result is claimed.

# SR-006D

PR #8 head `e3c6c1c` passed [TypeScript](https://github.com/Sumanpradhan1706/stellar-revive/actions/runs/50889270384) and [payment](https://github.com/Sumanpradhan1706/stellar-revive/actions/runs/50889270487). Merge `32b3aa2` passed [TypeScript](https://github.com/Sumanpradhan1706/stellar-revive/actions/runs/50889843189) and [payment](https://github.com/Sumanpradhan1706/stellar-revive/actions/runs/50889843319). Those eight jobs cover SR-006C.

The local default suite passed 585 tests across 19 files including two new controlled bridge cases. Missing host reports failed all four opt-in comparisons. Frozen Cargo resolution and formatting passed. Windows Application Control error 4551 prevented compilation, Clippy and native tests. See the [isolated host probes](SOROBAN_HOST_INTEROPERABILITY.md) for reproduction and the remaining evidence requirements.

# SR-006C-R1

The Windows default run passed 583 tests across 19 files. It preserves the previous 540 cases and adds 43 controlled regressions. Before correction, an inconsistent balance at one ledger reached the synthetic sender, conflicting transaction metadata produced both terminal outcomes, and a rejected transport could still write a delayed body. The [execution suite](../packages/stellar-adapter/deployment-execution.test.ts) checks these cases, header continuity, source sequence metadata, reservation retention and interruption.

The same opt-in command below passed 213 deployment tests with the verified WASM. One additional isolated Node process loads the compiled coordinator and deployment socket, supplies a valid synthetic approval, and verifies that neither production route can issue a request. No live RPC, host simulation or owner signature was used.

# SR-006C

[PR #7](https://github.com/Sumanpradhan1706/stellar-revive/pull/7) at `59fada9ee50256ffc289022b22915dc1ae50057a` passed [three TypeScript jobs](https://github.com/Sumanpradhan1706/stellar-revive/actions/runs/50875062793) and [payment](https://github.com/Sumanpradhan1706/stellar-revive/actions/runs/50875062895). Merge `a21bc5046505af84062731520972b320027826bd` passed [three TypeScript jobs](https://github.com/Sumanpradhan1706/stellar-revive/actions/runs/50875647839) and [payment](https://github.com/Sumanpradhan1706/stellar-revive/actions/runs/50875647548). These jobs cover the baseline. SR-006C has local verification only.

The Windows run passed 540 default tests across 19 files, including 458 existing cases and 82 [execution tests](../packages/stellar-adapter/deployment-execution.test.ts). The classic subset passed 129. The deployment suites passed 169 with the verified payment WASM, including four CLI cases on simulated protocols 27 and 30 and two compiled-process races. The artifact suite passed nine cases with the authenticated WASM and inspection report. These overlapping runs are separate. For the deployment integration run, use the SR-006A/B fixture location below after building the workspace.

```powershell
$env:SR_VERIFY_DEPLOYMENT = '1'
try {
  node node_modules/pnpm/bin/pnpm.cjs exec vitest run packages/stellar-adapter/deployment.test.ts packages/stellar-adapter/deployment-execution.test.ts
} finally {
  Remove-Item Env:SR_VERIFY_DEPLOYMENT
}
```

RPC responses, journal interruptions and TLS are controlled. No compatible local host was available. [Live execution remains disabled](DEPLOYMENT_EXECUTION.md#evidence-boundary).

# SR-006A/B

Baseline `d920f6aa6415408bf71f953a315a08a546453e4f` includes `8a16f786f788bcd246786778e3bc1bad28c4c996`. PR #6 [TypeScript](https://github.com/Sumanpradhan1706/stellar-revive/actions/runs/50806467193) and [payment](https://github.com/Sumanpradhan1706/stellar-revive/actions/runs/50806467169) passed, as did merged main [TypeScript](https://github.com/Sumanpradhan1706/stellar-revive/actions/runs/50807105180) and [payment](https://github.com/Sumanpradhan1706/stellar-revive/actions/runs/50807105158). These eight jobs cover SR-005 only.

Before R1 the local Windows suite passed 423 tests across 18 files including the 377 baseline cases. R1 retained those cases and added 35, passing 458 across 18 files. The focused default suite passed 81 tests. The classic transaction subset passed 129 tests. The [deployment](DEPLOYMENT_PREPARATION.md) tests use controlled fetch responses and fixture signatures. For the four additional CLI cases (upload and creation at simulated protocols 27 and 30), place the verified SR-005 release under `.tmp/SR-005-R1-8a16f78/extracted/payment.wasm`. The tests enforce its known SHA-256. Run after the workspace build in PowerShell.

```powershell
$env:SR_VERIFY_DEPLOYMENT = '1'
node node_modules/pnpm/bin/pnpm.cjs exec vitest run packages/stellar-adapter/deployment.test.ts
Remove-Item Env:SR_VERIFY_DEPLOYMENT
```

The R1 opt-in run passed 85 tests. Synthetic module tests substitute the fixture hash through a Vitest spy. The real-byte CLI cases and policy-rejection cases restore the production policy. All simulation responses are synthetic.

On December 21, 2026, read-only Testnet getNetwork reported protocol 30. SDK 17.5.0 decoded the signed millisecond header for ledger 6367396. Its canonical XDR, hash, protocol and close time agreed with getLatestLedger. This checks the RPC representation, without proving consensus. No local host or authorized unreserved simulation source was available. No live simulation, submission, instance initialization, contract interaction or recovery was demonstrated.

# SR-005

Fast-forwarded main to PR #4 merge `77b89fbaa7c4f8585cbbf6bec2c27b623ffcd3ec`. The [SR-004C push](https://github.com/Sumanpradhan1706/stellar-revive/actions/runs/49631337526), [PR #4](https://github.com/Sumanpradhan1706/stellar-revive/actions/runs/49743426532) and [merged main](https://github.com/Sumanpradhan1706/stellar-revive/actions/runs/49743908916) each passed Ubuntu, macOS and Windows. These runs cover the baseline only.

Run the root checks below and `node node_modules/pnpm/bin/pnpm.cjs exec vitest run packages/core/artifact.test.ts packages/stellar-adapter/contracts.test.ts`. The default suite uses generic WASM parser inputs and injected RPC responses. It never connects to a chain for contract inspection. The controlled Windows checks exposed protected ancestors above the blueprint directory. Canonical checks now start at that directory and race tests confirm mutation actually occurred. The deadline implementation uses the project's ES2023 target.

Local agent verification on Windows passed ESLint, Prettier, strict TypeScript and all three workspace builds. Vitest passed 377 tests across 17 files, including the 352 baseline cases. The focused run passed 25 tests across two files. All ten command help checks, both offline examples and deterministic JSON comparisons passed. The missing release artifact produced the expected exit 1. This is controlled evidence only.

No Rust or Stellar tools were available locally. The [locked contract workflow](../.github/workflows/contracts.yml) must run native tests, format, Clippy, the release build and the opt-in real-artifact test before SR-005 is fully verified. Follow the [build instructions](SOROBAN_CONTRACTS.md) on a permitted host. No live contract, restoration or deployment claim is made.

# SR-004C consolidated verification

## Controlled results

All 352 tests in 15 files passed in 51.13 seconds, with zero failed or skipped. This includes 307 merged tests, 16 inspection tests and 29 additional ChangeTrust tests. ESLint, Prettier, strict TypeScript and all three package builds passed. Node CLI 0.1.0 printed root and nine command help pages. Both checked-in examples validated and produced deterministic JSON plans (2 and 6 resources). The empty public map yielded three unknown accounts and three uninspected resources with matching repeated JSON. The unbound funding preview exited 2 and missing ChangeTrust limit exited 1. The controlled CLI exercises exits 0–3 and the shared tests cover confirmed failure exit 4.

Checkpoint A passed 323 tests in 45.13 seconds. Checkpoint B passed 331 tests in 45.65 seconds. Intermediate checks caught an unused test alias, an overly narrow synthetic RPC fixture type and a TypeScript narrowing problem combining line and account observations. Those were corrected. A concurrent formatting check encountered temporary test files. The sequential rerun passed without changing exclusions.

Inspection passed 50/50 in 4.59 seconds across three files. Preparation and ChangeTrust passed 65/65 in 16.98 seconds across two files. Guarded execution and reconciliation passed 77/77 in 42.07 seconds across two files. These groups overlap because the 29 ChangeTrust tests run in both transaction selections.

```powershell
node node_modules/pnpm/bin/pnpm.cjs lint
node node_modules/pnpm/bin/pnpm.cjs format:check
node node_modules/pnpm/bin/pnpm.cjs typecheck
node node_modules/pnpm/bin/pnpm.cjs test
node node_modules/pnpm/bin/pnpm.cjs build
node node_modules/pnpm/bin/pnpm.cjs exec vitest run packages/stellar-adapter/trustlines.test.ts packages/core/inspection.test.ts apps/cli/inspect.test.ts
node node_modules/pnpm/bin/pnpm.cjs exec vitest run packages/stellar-adapter/transactions.test.ts packages/stellar-adapter/change-trust.test.ts
node node_modules/pnpm/bin/pnpm.cjs exec vitest run packages/stellar-adapter/creation.test.ts packages/stellar-adapter/change-trust.test.ts
```

The new tests use synthetic keys, SDK XDR, injected transports, temporary state roots and independent Node processes. The compiled CLI fixtures disable fetch and the HTTPS requester. Tests cover both asset widths, altered signatures and bodies, exact limits, incremental reserve, issuer policy, one-claim contention, interruption before and during a simulated exchange, bounded polling, restart, expired artifacts, attribution and contradictory line observations.

A separate agent reviewed source and followed up on corrections. Author review also checked the installed SDK and the [RPC wire format](https://github.com/stellar/go-stellar-sdk/blob/main/protocols/rpc/get_ledger_entries.go). Corrections cover unexpected entry fields, optional sponsorship XDR, issuer sequence consistency, stale logical IDs, freshness after journal scans and incompatible post-confirmation observations. This review carries no external audit certification.

No live Stellar operation was performed for this milestone. Live trustline reads, external ChangeTrust signing, guarded live submission remain unverified. Hosted SR-004C results are recorded above. PR #3 baseline results and the prior owner-observed block are separate evidence.

# SR-004C-1

## Hosted baseline

The public GitHub Actions API reported all three CI runs completed successfully on attempt 1. Each run passed `checks (ubuntu-latest)`, `checks (windows-latest)` and `checks (macos-latest)`. These results cover the merged baseline only.

| Event            | Commit                                     | Run                                                                                        | Passed |
| ---------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------ | ------ |
| Feature push     | `a4857ce097c65ecd4d9922b35228055682cced8e` | [49549171953](https://github.com/Sumanpradhan1706/stellar-revive/actions/runs/49549171953) | 3/3    |
| PR #3            | `a4857ce097c65ecd4d9922b35228055682cced8e` | [49549629193](https://github.com/Sumanpradhan1706/stellar-revive/actions/runs/49549629193) | 3/3    |
| Merged main push | `2b60d80c974d7e70bf0c9f50799e8548ff6618a6` | [49552346121](https://github.com/Sumanpradhan1706/stellar-revive/actions/runs/49552346121) | 3/3    |

## Local controlled inspection

The clean main checkout at `2b60d80` was the starting point for `feat/sr-004c-1-asset-trustline-inspection`. Node 24.15.0, local pnpm 10.34.10 and Stellar SDK 17.5.0 were used. Strict type checking and all three builds passed. Vitest passed 323 tests across 14 files in 39.41 seconds, including the 307 baseline tests. All 16 focused cases in `packages/stellar-adapter/trustlines.test.ts` passed. A test fixture initially inferred only the v0 extension variant and was corrected to accept the SDK's TrustLineEntryExt union.

Tests use synthetic public addresses and SDK-generated ledger XDR with a mocked fetch boundary. They exercise both code representations, case, distinct issuers, invalid bindings, exact amounts and liabilities, flags, skips, orphaned lines, malformed batches, height conflicts, identity checks, timeouts, batch limits and deterministic CLI reports. Only getNetwork and getLedgerEntries are allowed in these fixtures.

The compiled CLI reported 0.1.0. Root and all nine command help checks passed. The payment blueprint validated and planned six resources. Human and JSON inspection with the checked-in empty bindings returned three unknown accounts and three uninspected resources without RPC. No live trustline interoperability or hosted SR-004C-1 result is claimed. No transaction or reservation action was taken.

# SR-004B and R1 finalization for PR #3

**Owner-verified live Testnet observations.** Connectivity, account inspection, preparation, external signing, cryptographic signature verification and preview succeeded. Owner-authorized issuer execution stopped before dispatch with zero requests. The durable v1 block remains in effect. Its cause is unknown. A ledger transition remains a hypothesis. The customer was created outside StellarRevive's guarded workflow.

**Controlled evidence.** The owner independently verified 306 production tests, 47 creation tests and 44 local signing helper checks and approved R1 for the trusted-local scope. Finalization added one initial publication acknowledgement regression. The final local production run passed 307 of 307 in 13 files (38.09 seconds). The creation suite passed 48 of 48 (35.87 seconds). Controlled fixtures exercised authorized dispatch, ledger confirmation, reconciliation, bounded ledger-transition reacquisition, journal compatibility, diagnostics, process contention and interruption.

The new case publishes the first reservation and throws before returning its snapshot. No dispatch occurs. A fresh journal instance sees the same reserved head, reconciliation exits 3 and another project using the same source is blocked. [Publication failure](TRANSACTION_ATTEMPTS.md#lost-reservation-acknowledgement) cannot establish that no record exists.

**Pending or deferred.** Successful guarded live submission remains unverified. Hosted CI was pending at finalization and subsequently passed as recorded above. R2 closure remains design-only, deferred and unverified. No historical record was changed.

# SR-004B-R1 verification

## Owner evidence before R1

The owner demonstrated live Testnet preparation, external Stellar Lab signing, independent verification and read-only preview. The customer was created externally. The guarded issuer execution returned safety-block, exit 2 and zero requests. Reconciliation reported blocked, exit 3. The expired [historical attempt](PRE_DISPATCH_CLOSURE.md#decision-for-the-historical-attempt) remains reserved against the source. The original catch discarded the reason and the state machine has no closure path. A ledger transition is one hypothesis. No exact cause is established.

## Controlled R1 run

The 294 earlier cases and 12 additions passed together in 13 files (306 passed, zero failed or skipped, 39.96 seconds). The isolated creation suite passed 47 of 47 in 35.66 seconds. Tests use synthetic identities, scripted RPC replies, disposable journals and controlled transports. The local helper separately passed 44 checks with zero network calls. ESLint, strict type checking and all three workspace builds passed. The compiled CLI returned version 0.1.0 and help for the root and all nine commands.

Coverage includes a validated one-ledger split followed by complete reacquisition and one simulated dispatch after uncertainty, a shared deadline and read budget, regression and linkage failures, changed account policy, expiry, forged error messages, v1 compatibility, v2 restart diagnostics, failed diagnostic persistence and a lost uncertainty publication acknowledgement. The first new success fixture incorrectly placed confirmation at the observation ledger. The verifier rejected it and the corrected fixture uses a later ledger. Lint excludes private runtime directories, including ignored helper scripts, which have their own offline checks.

No live transaction, authorization renewal, reservation closure or journal migration was performed for R1. At the R1 review, hosted CI and real guarded submission were unverified.

# SR-004B controlled verification

The clean baseline on `feat/sr-004b-account-creation` at `6ac29f0` passed 259 tests in 12 files in 14.23 seconds. Node 24.15.0 and local pnpm 10.34.10 were used. The pre-review workspace run passed 281 tests across 13 files in 18.76 seconds with zero failures or skips. All 22 focused tests passed in 14.46 seconds, including paired SDK account XDR observations. ESLint, Prettier, strict TypeScript and all three builds passed.

## Security review

The reviewed workspace passed 294 tests in 13 files in 42.94 seconds. The isolated creation suite passed 35 tests in 36.99 seconds. Both runs had zero failures and zero skips. The 281 earlier cases remain, with corrections to synthetic ledger times and destination appearance so those fixtures describe consistent ledger transitions. The review adds 13 cases. ESLint, strict type checking and all three builds passed locally.

- Compiled child processes terminated before reservation, during publication, during reinspection, after uncertain publication, during dispatch, after acknowledgement, during lookup and during terminal publication. The harness used disposable data and blocked native network access. Restart checks covered interrupted claims and lookup without the original signing files.
- Process races covered aliases, projects, identical and different hashes, a higher sequence, an independent source and concurrent reconciliation. Filesystem tests covered damaged histories, incomplete slots, invalid encodings, hard links, directory junctions on Windows and growth during reads.
- Controlled replies exercised header conflicts, changed sequence, acknowledgement regression, clock conflicts, cancellation, response size, duplicate fields and expiry during a simulated TLS handshake. These checks do not establish power-loss durability, POSIX behavior on this Windows run, external signer support or live RPC interoperability.

## Controlled demonstrations

- The compiled CLI ran in temporary Git-ignored state and artifact directories with synthetic identities and injected RPC replies. Child processes disabled fetch and HTTPS requests. A separate adapter test supplied a fake HTTPS requester and checked the endpoint, single POST and redirect rejection.
- Preview created no journal. One simulated PENDING submission confirmed matching success at synthetic ledger 101. TRY_AGAIN_LATER produced exit 3. A later matched failure produced exit 4 with zero additional dispatches.
- Independent Node processes contended for the same source across projects and aliases. Exactly one reservation won. A second source succeeded independently. Deliberate process exits before and during simulated dispatch left reserved and submission-uncertain records respectively. After removing the synthetic signing files and advancing the test clock beyond expiry, the latter confirmed through read-only lookup. No release followed missing history or timeout.
- The initial controlled run used no live RPC, funding, wallet or account creation. See the later owner evidence above.

```powershell
node node_modules/pnpm/bin/pnpm.cjs build
node node_modules/pnpm/bin/pnpm.cjs exec vitest run packages/stellar-adapter/creation.test.ts
```

# SR-004A controlled verification

## Owner verification on December 15, 2026

The owner independently verified `feat/sr-004a-secure-transactions` against baseline `8c8d93d`. ESLint, Prettier, strict TypeScript and all three workspace builds passed.

| Owner-run Vitest suite     |  Passed |      Duration |
| -------------------------- | ------: | ------------: |
| Full workspace (12 files)  | 259/259 | 12.11 seconds |
| Isolated transaction suite |   36/36 | 15.61 seconds |

The owner verified both `prepare-transaction` and `verify-transaction` and confirmed that SR-004A exposed no live transaction submission command. Git whitespace checks passed. Local reservations and transaction artifacts remained untracked. The reverse applicability check for the reviewed diff returned exit code 0 before the owner documentation update.

The independent static review approved SR-004A for pull request creation. The owner subsequently confirmed all six hosted push and PR checks passed for feature commit `6b5ac16` and PR #2 merged at `6ac29f0`. Live RPC interoperability, actual external signer compatibility and live submission were outside that verification.

## December 15 security review

The final workspace run passed 259 tests in 12 files with zero failures or skips in 13.23 seconds. Lint, formatting, strict TypeScript and all three builds passed. The focused suite passed 36 tests after seven new cases and extensions to existing fixtures. Coverage includes inherited fields, fabricated verification claims, expiry at dispatch, escaped duplicate properties, signature hints, account extension consistency, RPC zero values, duplicate replies, file collisions, hard links and a directory junction or symlink. The test workspace uses synthetic identities and disposable files. Live source reads and owner-controlled signer interoperability remain unverified.

## Initial implementation

Local lint, formatting, strict type checking and all three package builds passed. Prettier initially flagged the CLI registration file. Formatting it again resolved the check.

Started from a clean `feat/sr-004a-secure-transactions` at `8c8d93d`. Baseline Vitest passed 223 tests in 11 files. The expanded local suite passed 252 tests across 12 files, including the 223 regressions. The 29 additions exercise exact amounts and sequences, controlled ledger evidence, signed body mutations, lifecycle deadlines, authorization and CLI files.

```powershell
node node_modules/pnpm/bin/pnpm.cjs build
node node_modules/pnpm/bin/pnpm.cjs exec vitest run packages/stellar-adapter/transactions.test.ts
```

The compiled CLI test injects source evidence in a temporary workspace, parses preparation JSON, checks exclusive creation and verifies a synthetic signature through the built entry point. No live RPC, Friendbot request, external wallet or owner credentials were used for SR-004A.

# SR-003B verification

## Owner verification on December 14, 2026

**Controlled checks.** The owner independently ran ESLint, Prettier, strict TypeScript and the workspace build on Windows. All three packages compiled. Vitest passed 223 tests in 11 files with zero failures in 4.22 seconds. The separate finalization run passed the same 223 tests in 4.54 seconds, with no live funding requests. The owner subsequently confirmed both feature and pull request GitHub Actions workflows passed and PR #1 merged.

**Live Testnet demonstration.** The owner supplied these observations for `stellar-payment-demo`, resource `account:admin`, public identity `[redacted]`. The disposable identity was managed outside StellarRevive. Windows Application Control blocked the Stellar CLI executable. The demonstration did not depend on it.

| Stage                            | Ledger observations                                            | Funding requests | Outcome                                                             | Exit       |
| -------------------------------- | -------------------------------------------------------------- | ---------------: | ------------------------------------------------------------------- | ---------- |
| Preview                          | Absent at 6242415                                              |                0 | `preview-ready` / `would-request-funding`                           | Unreported |
| First authorized execution       | Absent at 6242417, absent again at 6242418, present at 6242419 |                1 | `acknowledged`, then `present-after-attempt` / `presence-confirmed` | 0          |
| Independent read-only inspection | Present, ledger unreported                                     |                0 | `account-found` / `keep`                                            | Unreported |
| Repeat preview                   | Present at 6242436                                             |                0 | `already-present`                                                   | Unreported |
| Repeat authorized execution      | Present at 6242438                                             |                0 | `already-present` / `account-found`                                 | 0          |

The final read at ledger 6242419 and both repeat runs reported exactly **100000000000 stroops (10,000 test XLM)**. The intervening inspection performed no blockchain writes and counted `present=1`, `absent=0`, `unknown=2`, `not-inspected=3`. The acknowledgement and subsequent presence are separate observations. They do not independently establish which transaction caused the change.

**Local reservation.** The owner confirmed that the public bindings and Testnet attempt reservation remained in the ignored `.revive/` directory. `git ls-files -- .revive/` returned no tracked files. The repeat execution skipped on observed presence. The local guard does not provide distributed exactly-once execution or complete recovery.

## Earlier development checks

Windows, Node 24.15.0, local pnpm 10.34.10. Clean starting tree on `feat/sr-003b-account-provisioning` at `385b93118edd72e62dc0d14241a5e0fcfdba70ed`. Baseline 160 passes in eight files. Initial suite 206 passes. Final safety review 223 passes in eleven files, zero failures or skips. Lint, formatting, type checking and build passed. No new dependencies, changes to examples, hosted CI or cross-platform runs.

The implementation safety review used controlled tests for post-reservation evidence and record replacement, directory junctions, ambiguous response exits, numeric rounding and stalled bodies. The read-only development checks below predate the owner demonstration.

## Controlled tests

Automated funding tests use injected services or mocked HTTPS. They cover explicit selection, authorization, identity failures, response limits, redirects, HTTP failures, timeouts, delayed visibility, stale evidence, exact balances and uncertain outcomes. Two concurrent CLI invocations shared a state directory and attempted one simulated request. Two independent Node processes also competed for a single reservation. Tests use temporary directories. The existing ignore rule covers local state and the owner bindings path.

## Commands

From the root, grouped and deduplicated. The two empty-binding previews returned exit 2 as expected. Version was 0.1.0. Both examples validated. Parsed payment plan and inspection JSON showed six steps and three unknown plus three deferred resources.

```powershell
git status --short --branch
git log -4 --oneline
git rev-parse HEAD
git ls-files
node --version
node node_modules/pnpm/bin/pnpm.cjs test > $env:TEMP/sr003baseline.log
node node_modules/typescript/bin/tsc --noEmit -p tsconfig.tests.json
node node_modules/vitest/vitest.mjs run packages/stellar-adapter packages/core/provision.test.ts
node node_modules/vitest/vitest.mjs run apps/cli/provision.test.ts
node node_modules/prettier/bin/prettier.cjs --write "apps/cli/**/*.ts" "packages/**/*.ts" --log-level warn
node node_modules/prettier/bin/prettier.cjs --write README.md SECURITY.md ROADMAP.md "docs/*.md" --log-level warn
node node_modules/pnpm/bin/pnpm.cjs lint
node node_modules/pnpm/bin/pnpm.cjs format:check
node node_modules/pnpm/bin/pnpm.cjs typecheck
node node_modules/pnpm/bin/pnpm.cjs test
node node_modules/pnpm/bin/pnpm.cjs build
node apps/cli/dist/index.js --help
node apps/cli/dist/index.js --version
node apps/cli/dist/index.js validate examples/minimal/revive.yaml
node apps/cli/dist/index.js validate examples/payment-demo/revive.yaml
node apps/cli/dist/index.js plan examples/payment-demo/revive.yaml --json | node -e "console.log(JSON.parse(require('fs').readFileSync(0,'utf8')).steps.length)"
node apps/cli/dist/index.js inspect examples/payment-demo/revive.yaml --bindings examples/payment-demo/bindings.json --json | node -e "console.log(JSON.parse(require('fs').readFileSync(0,'utf8')).summary)"
node apps/cli/dist/index.js provision-account examples/payment-demo/revive.yaml --bindings examples/payment-demo/bindings.json --account admin
$LASTEXITCODE
node apps/cli/dist/index.js provision-account examples/payment-demo/revive.yaml --bindings examples/payment-demo/bindings.json --account admin --json
$LASTEXITCODE
git check-ignore -v .revive/testnet-example.json .revive/owner-public.json
git status --short -uall
git diff --stat
git diff --check
```

## Earlier live reads without funding

Doctor first failed in the network sandbox. With network permission it verified Testnet protocol 30 and healthy status at ledger 6225525. The hardened inspector found the two published fixtures at ledgers 6225527 and 6225531. The [Stellar XDR example](https://developers.stellar.org/docs/data/apis/rpc/api-reference/methods/getLedgerEntries) was absent at 6225533. The following checks used public documentation addresses exclusively for reads. Never fund these addresses.

```powershell
node apps/cli/dist/index.js doctor --network testnet
node --input-type=module -e "import {accountInspector} from './packages/stellar-adapter/dist/index.js'; console.log(await accountInspector.lookup('testnet',['GALAXYVOIDAOPZTDLHILAJQKCVVFMD4IKLXLSZV5YHO7VY74IWZILUTO']))"
node --input-type=module -e "import {accountInspector} from './packages/stellar-adapter/dist/index.js'; console.log(await accountInspector.lookup('testnet',['GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN']))"
node --input-type=module -e "import {accountInspector} from './packages/stellar-adapter/dist/index.js'; console.log(await accountInspector.lookup('testnet',['GAF67IMC4Y3SAEDHZMN57J5G22A7M34R4OFDA6PDO4I4VINS25ZYLBZZ']))"
$folder = New-Item -ItemType Directory -Path (Join-Path $env:TEMP ([guid]::NewGuid()))
$file = Join-Path $folder.FullName 'public.json'
[IO.File]::WriteAllText($file,'{"version":1,"project":"stellar-payment-demo","network":"testnet","accounts":{"admin":"GAF67IMC4Y3SAEDHZMN57J5G22A7M34R4OFDA6PDO4I4VINS25ZYLBZZ"}}')
node apps/cli/dist/index.js provision-account examples/payment-demo/revive.yaml --bindings $file --account admin
$json = node apps/cli/dist/index.js provision-account examples/payment-demo/revive.yaml --bindings $file --account admin --json
$json
$json | node -e "console.log(JSON.parse(require('fs').readFileSync(0,'utf8')).status)"
```

Observed human output and separately parsed JSON from the compiled CLI during development, before adding the read-only reservation check to preview.

```text
Project: stellar-payment-demo
Network: testnet
Account: account:admin | GAF67IMC4Y3SAEDHZMN57J5G22A7M34R4OFDA6PDO4I4VINS25ZYLBZZ
Mode: preview
Initial: absent at ledger 6225535
Funding requests: 0
Result: preview-ready | would-request-funding
```

```json
{
  "project": "stellar-payment-demo",
  "network": "testnet",
  "id": "account:admin",
  "mode": "preview",
  "address": "GAF67IMC4Y3SAEDHZMN57J5G22A7M34R4OFDA6PDO4I4VINS25ZYLBZZ",
  "initial": { "state": "absent", "ledger": 6225535 },
  "status": "preview-ready",
  "reason": "would-request-funding",
  "fundingRequests": 0
}
```

These earlier reads used documentation fixtures and sent zero funding requests. The [owner demonstration](#owner-verification-on-december-14-2026) used a separate disposable identity.

# SR-003A verification

Baseline 2641479 on feat/sr-003a-resource-inspection was clean. Local pnpm 10.34.10 ran 105 passing baseline tests and passed lint, formatting and type checking. The first expanded run had 157 passes and three CLI subprocess timeouts. After moving SDK loading to the commands that use it, all 160 tests in eight files passed in 4.16 seconds, zero failed or skipped, with unchanged timeouts. Final quality checks and build passed.

```powershell
node node_modules/pnpm/bin/pnpm.cjs --version
node node_modules/pnpm/bin/pnpm.cjs lint
node node_modules/pnpm/bin/pnpm.cjs format:check
node node_modules/pnpm/bin/pnpm.cjs typecheck
node node_modules/pnpm/bin/pnpm.cjs test
node node_modules/pnpm/bin/pnpm.cjs build
node node_modules/pnpm/bin/pnpm.cjs revive validate examples/minimal/revive.yaml
node node_modules/pnpm/bin/pnpm.cjs revive plan examples/payment-demo/revive.yaml
node apps/cli/dist/index.js plan examples/payment-demo/revive.yaml --json
node apps/cli/dist/index.js inspect examples/payment-demo/revive.yaml --bindings examples/payment-demo/bindings.json
node apps/cli/dist/index.js inspect examples/payment-demo/revive.yaml --bindings examples/payment-demo/bindings.json --json
git status --short -uall
git diff --stat
git diff --check
```

The minimal file validated. Both JSON outputs parsed with JSON.parse in the restricted sandbox and contained six resources. Plan stayed offline, with a separate test verifying zero inspector calls. The empty bindings CLI returned exit 0, three unknown and three not-inspected. Account presence, absence, errors and exact balances were tested with controlled responses.

## Separate live Testnet observation

With network permission, the compiled adapter queried the public account from the [official account ledger key example](https://developers.stellar.org/docs/data/apis/rpc/api-reference/methods/getLedgerEntries).

```powershell
node --input-type=module -e "import {accountInspector} from './packages/stellar-adapter/dist/index.js'; console.log(await accountInspector.lookup('testnet',['GALAXYVOIDAOPZTDLHILAJQKCVVFMD4IKLXLSZV5YHO7VY74IWZILUTO']))"
```

The Testnet identity check passed and returned a matching account at ledger 6211797 with 100001000066 stroops. This observation can change. No live absence or funding-readiness claim is made. Hosted CI and other operating systems were not run.

# SR-002 verification

Windows, Node 24.15.0, pnpm 10.34.10, baseline bd85a19. Existing SR-001 results were reproduced with 50 passes. The first expanded run passed 104 tests. After adding direct schema coverage the final run passed 105 across five files, zero failures or skips. Lint, Prettier, strict type checking and builds passed. No installation or live Testnet calls were needed.

```powershell
node node_modules/pnpm/bin/pnpm.cjs --version
node node_modules/pnpm/bin/pnpm.cjs lint
node node_modules/pnpm/bin/pnpm.cjs format:check
node node_modules/pnpm/bin/pnpm.cjs typecheck
node node_modules/pnpm/bin/pnpm.cjs test
node node_modules/pnpm/bin/pnpm.cjs build
node node_modules/pnpm/bin/pnpm.cjs revive --help
node node_modules/pnpm/bin/pnpm.cjs revive --version
node node_modules/pnpm/bin/pnpm.cjs revive validate examples/minimal/revive.yaml
node node_modules/pnpm/bin/pnpm.cjs revive validate examples/payment-demo/revive.yaml
node node_modules/pnpm/bin/pnpm.cjs revive plan examples/minimal/revive.yaml
node node_modules/pnpm/bin/pnpm.cjs revive plan examples/payment-demo/revive.yaml
node node_modules/pnpm/bin/pnpm.cjs --silent revive plan examples/payment-demo/revive.yaml --json
node apps/cli/dist/index.js plan examples/payment-demo/revive.yaml --json
node --permission --allow-fs-read=* apps/cli/dist/index.js plan examples/payment-demo/revive.yaml --json
git status --short
git diff --stat
git diff --check
```

Help listed plan and version remained 0.1.0. Minimal and payment plans contained two and six steps respectively. The silent pnpm command emitted JSON without a banner. Both direct invocations ran in the network-restricted sandbox. JSON.parse accepted their complete output with six steps. The CLI subprocess tests generated invalid references and cycles in temporary files and confirmed stderr, empty stdout and exit 1. No hosted CI or other OS was run.

# SR-001 execution record

Date: 2026-12-12 (Asia/Calcutta). Commands are grouped and deduplicated; checks were repeated after fixes. Commands ran from the workspace root in PowerShell. Edits used the patch tool and Prettier. No git init/add/commit/push was executed.

## Environment inspection

```powershell
Get-Location
Get-ChildItem -Force
node --version
npm.cmd --version
pnpm.cmd --version
git --version
git status --short
rg --files -g AGENTS.md -g package.json -g pnpm-lock.yaml
```

Node v24.15.0, npm 11.12.1, Git 2.54.0.windows.1. Global pnpm was blocked by Device Guard. No Git repository or source files existed. Existing .vscode settings were preserved.

## Package metadata

```powershell
npm.cmd view pnpm version engines --json
npm.cmd view typescript version --json
npm.cmd view @stellar/stellar-sdk version engines --json
npm.cmd view commander version engines --json
npm.cmd view zod version --json
npm.cmd view yaml version --json
npm.cmd view vitest version engines --json
npm.cmd view eslint version engines --json
npm.cmd view typescript-eslint version peerDependencies --json
npm.cmd view prettier version --json
npm.cmd view tsx version engines --json
npm.cmd view @types/node@24 version --json
npm.cmd view typescript@5 version --json
npm.cmd view eslint@9 version --json
npm.cmd view @eslint/js@9 version --json
npm.cmd view pnpm@10 version --json
npm.cmd view vitest@4 version engines --json
npm.cmd view eslint@10 version engines --json
npm.cmd view @eslint/js@10 version --json
```

Initial sandbox queries failed with EACCES; permission-enabled queries succeeded. The remaining restricted query batch was interrupted. tsx was inspected but not installed; plain tsc sufficed.

## Installation and initial checks

```powershell
npm.cmd install --prefix .tools --no-package-lock --no-save pnpm@10.34.10
node .tools/node_modules/pnpm/bin/pnpm.cjs --version
node .tools/node_modules/pnpm/bin/pnpm.cjs install
node .tools/node_modules/pnpm/bin/pnpm.cjs add -Dw eslint@10.17.0 @eslint/js@10.0.1
node .tools/node_modules/pnpm/bin/pnpm.cjs add -Dw pnpm@10.34.10
node .tools/node_modules/pnpm/bin/pnpm.cjs build
node .tools/node_modules/pnpm/bin/pnpm.cjs typecheck
node .tools/node_modules/pnpm/bin/pnpm.cjs test
node .tools/node_modules/pnpm/bin/pnpm.cjs lint
node .tools/node_modules/pnpm/bin/pnpm.cjs format
node .tools/node_modules/pnpm/bin/pnpm.cjs install --frozen-lockfile --offline
node .tools/node_modules/pnpm/bin/pnpm.cjs revive --help
node .tools/node_modules/pnpm/bin/pnpm.cjs revive --version
node .tools/node_modules/pnpm/bin/pnpm.cjs revive validate examples/minimal/revive.yaml
Invoke-WebRequest -Uri https://www.apache.org/licenses/LICENSE-2.0.txt -OutFile LICENSE
```

Initial builds found the blocked global pnpm in nested scripts, then SDK protocolVersion and YAML visitor typing errors. The local dev runner and type corrections resolved them. The first passing suite contained 49 tests; the bounded-file-read test raised the final total to 50. Offline reinstall aborted with ERR_PNPM_ABORTED_REMOVE_MODULES_DIR_NO_TTY; normal frozen installation below passed in the original store context.

## Final checks and live connectivity

```powershell
node node_modules/pnpm/bin/pnpm.cjs install --frozen-lockfile
node node_modules/pnpm/bin/pnpm.cjs format
node node_modules/pnpm/bin/pnpm.cjs lint
node node_modules/pnpm/bin/pnpm.cjs format:check
node node_modules/pnpm/bin/pnpm.cjs typecheck
node node_modules/pnpm/bin/pnpm.cjs test
node node_modules/pnpm/bin/pnpm.cjs build
node node_modules/pnpm/bin/pnpm.cjs revive doctor --network testnet
node node_modules/pnpm/bin/pnpm.cjs audit --prod
node node_modules/pnpm/bin/pnpm.cjs audit
git diff --stat
```

All final checks succeeded; 50 passed, 0 failed, 0 skipped in 3 test files. Both audits found no known vulnerabilities. Git diff was unavailable because this is not a Git repository. Doctor failed with a network error in the sandbox, then succeeded with network permission:

```text
Testnet identity verified
RPC: https://soroban-testnet.stellar.org
Protocol: 30
Health: {"status":"healthy","latestLedger":6199128,"latestLedgerCloseTime":"1797019291","oldestLedger":6078169,"oldestLedgerCloseTime":"1796414492","ledgerRetentionWindow":120960}
```

Source and SDK inspection used Get-Content, Get-ChildItem and rg. Installed SDK declarations confirmed millisecond timeouts and read methods. A final pattern scan found no Stellar private keys, PEM private keys, GitHub token patterns, signing calls or transaction-submission calls in project sources. Ignore rules were reviewed for secrets, dependencies, generated files and local state. These checks are limited and do not constitute a comprehensive security audit.

## SR-006D-R3

Use the [R2 replay instructions](SOROBAN_HOST_INTEROPERABILITY.md#sr-006d-r3) for eight opt-in tests. The default suite uses synthetic data and needs no downloaded host reports. Keep CLI rejection, experimental preview and Linux probe results separate. Run the independent runner tests with `node --test tools/soroban-interop/results.test.mjs`. Both workspaces must pass frozen metadata and rustfmt. [R3 Linux](https://github.com/Sumanpradhan1706/stellar-revive/actions/runs/51390995102) completed both probes and four experimental comparisons. The released comparison gate failed in all four cases.

## SR-006D-R4A/B

Run the separate controlled checks with `node --test tools/soroban-rpc-interop/checks.mjs`. See [private RPC verification](SOROBAN_RPC_INTEROPERABILITY.md) for prerequisites and evidence limits. R1 Linux jobs failed before any completed simulation. The later [R2 run](https://github.com/Sumanpradhan1706/stellar-revive/actions/runs/51604328558) completed private unsigned upload simulation on both protocols.

### R4A/B-R1 review

Run formatting separately before tests. Repeat the controlled command above, check every harness module with `node --check` and parse the workflow and bootstrap shell without executing them. Review both serialized fixtures, mutation rejections and cleanup failures. Follow the [R1 evidence procedure](SOROBAN_RPC_INTEROPERABILITY.md#r1-evidence-and-failure-handling) for the difference between retained checks and confidential checks. No hosted execution is authorized by this review.

### R4A/B-R2 diagnostics

Use the same controlled command. Verify both protocol fixtures, exact startup forms, terminal errors, no simulation retry, shared deadlines, ledger conflicts, cancellation, bounded history and independent cleanup. Compare both archived R1 records through the read-only failure summary. See [R2 acquisition diagnostics](SOROBAN_RPC_INTEROPERABILITY.md#r2-acquisition-diagnostics). The later R2 results cover unsigned upload and a missing-code negative control. Genuine positive RPC creation remains unverified.

## SR-006D integration correction

Run `node --test tools/soroban-core-interop/checks.mjs` to verify [template integrity and registration exclusions](RPC_APPLICATION_PROPOSAL.md) and offline harness controls. No genuine R4C application is authorized. Live deployment remains disabled.

[R5](SOROBAN_HOST_INTEROPERABILITY.md#r5-and-compiled-cli-qualification) passed both native groups with the source wrapper. Local compiled replay passed all eight cases. After building, bind each authenticated report to its run and SHA-256 and use both host and compiled selectors. Require only upload and create for the selected protocol and group. Confirm the wrapper log for each and reject missing or extra passes. A subsequent genuine hosted run is required to qualify the compiled wrapper there.

## SR-010D/E/F local checks

Use [the dashboard guide](DASHBOARD.md). Run clean frozen installation, lint, format:check, typecheck, test and build in workflow order, then standalone checks separately. Avoid overlapping full suites and browser captures. Verify multi has six met objectives with partial status, false-success fails fresh verification and tampered has no plan. PR #13 and merged-main checks qualify the prior version only.

## Static website release

Run `pnpm pages:build` independently in two clean installations and compare `.generated/pages-manifest.json` under the dashboard package. Use `pnpm pages:preview` for the [static route and header checklist](DEPLOYMENT.md). Local checks cannot qualify provider behavior.
