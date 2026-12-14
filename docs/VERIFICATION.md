# SR-004A controlled verification

## Owner verification on December 15, 2026

The owner independently verified `feat/sr-004a-secure-transactions` against baseline `8c8d93d`. ESLint, Prettier, strict TypeScript and all three workspace builds passed.

| Owner-run Vitest suite     |  Passed |      Duration |
| -------------------------- | ------: | ------------: |
| Full workspace (12 files)  | 259/259 | 12.11 seconds |
| Isolated transaction suite |   36/36 | 15.61 seconds |

The owner verified both `prepare-transaction` and `verify-transaction` and confirmed that the CLI exposes no live transaction submission command. Git whitespace checks passed. Local reservations and transaction artifacts remained untracked. The reverse applicability check for the reviewed diff returned exit code 0 before this documentation update.

The independent static source review approved pull request creation within SR-004A's controlled Testnet-only scope. Hosted CI, live RPC interoperability, compatibility with an actual external signer and live submission remain unverified.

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
