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
