# Environment checkpoints and recovery reviews

After an independently observed change, use [recover-verify](RECOVERY_LIFECYCLE.md) with the baseline, disrupted and final checkpoints to check functional objectives and outstanding drift.

A checkpoint records what a Testnet project expected and what public reads actually showed. Save one when your environment is healthy. Later, compare the same project after a change. The plan tells an operator where to start investigating. It has no execution mode.

## Five-minute offline tour

With Git, Node 24 and the repository dependencies installed, run from the project root.

```sh
node node_modules/pnpm/bin/pnpm.cjs build
node examples/recovery/demo.mjs missing-holder
node examples/recovery/demo.mjs
```

The example builds synthetic public observations with a fixed clock, writes them into a disposable Git workspace and runs the compiled CLI twice per scenario. It uses SDK address validation and the normal checkpoint reader. It needs no wallet, network service, contract build or funding. The final command runs every case and checks exit codes, JSON and operator guidance. The example itself exits successfully when the checks pass.

In the healthy market, an issuer defines USD, a holder has its authorized trustline and the shop contract depends on that line and its admin. With the holder missing, look for these excerpts.

```text
account:holder | missing | config unchanged | ledger missing | account-found -> account-not-found | review-account
trustline:holder:usd | blocked | config unchanged | ledger blocked | trustline-authorized -> holder-absent
contract:shop | blocked | config unchanged | ledger unchanged
```

| Scenario         | Evidence relative to healthy                             | What to review                                                                                  |
| ---------------- | -------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| healthy          | Same values at a later read height                       | Six no-action rows. Independently verify contract state if needed.                              |
| missing-holder   | Negative account read, no eligible trustline read        | Check holder first. Line and shop depend on it.                                                 |
| different-issuer | Another public issuer address                            | Resolve conflicting account, asset and line identities.                                         |
| missing-code     | Active instance points to code with no active entry      | Check archive status and approved WASM before considering upload preparation.                   |
| missing-instance | No active instance                                       | Check archive, deterministic address and existing code before considering creation preparation. |
| incomplete       | Timeouts and unavailable contract evidence               | Obtain fresh evidence. No absence conclusion.                                                   |
| simulated-reset  | Three negative account reads and no active shop instance | Review accounts independently. Downstream actions remain blocked. Nothing establishes a reset.  |
| blocked          | Eligible line absent and shop absent                     | Review the line first. The contract remains blocked.                                            |

## Capture and compare

Use a trusted local Git workspace with `.revive-checkpoints/` ignored. Use a public-only [bindings file](RESOURCE_BINDINGS.md) and a [version-one blueprint](../examples/payment-demo/revive.yaml). Put only public names and relative artifact paths in that blueprint. The following illustrative commands **contact Testnet** for mapped resources. Replace the input names with your own public files.

```sh
node apps/cli/dist/index.js checkpoint revive.yaml --bindings public.json --out .revive-checkpoints/healthy.json --json
node apps/cli/dist/index.js diff revive.yaml --bindings public.json --checkpoint .revive-checkpoints/healthy.json
node apps/cli/dist/index.js recover-plan revive.yaml --bindings public.json --checkpoint .revive-checkpoints/healthy.json --json
```

Each current inspection is independent. To review exactly the same observations twice, save a second checkpoint under a fresh name such as `today.json` and compare the files **offline**.

```sh
node apps/cli/dist/index.js diff --checkpoint .revive-checkpoints/healthy.json --current .revive-checkpoints/today.json --json
node apps/cli/dist/index.js recover-plan --checkpoint .revive-checkpoints/healthy.json --current .revive-checkpoints/today.json
```

Use forward slashes and one lowercase name starting with a letter, up to 48 letters, digits, underscores or hyphens plus `.json`. Windows device names and the pending- prefix are reserved. No nested paths. Capture uses exclusive creation, sync, readback and a no-replacement hard link. Use a trusted local filesystem with stable file identity, hard links and private access controls. Keep the directory owner-only on POSIX and restrict inherited Windows ACLs. A crash can leave a pending file or extra link. Preserve the directory and inspect it manually before relying on a capture. Never use a pending file as a baseline. Path checks cannot defend against a hostile process with equal access.

Exit 0 means complete capture, clean comparison or no proposed intervention. A complete capture can contain confirmed absence. Exit 2 means a usable but incomplete capture, or a comparison or plan requiring attention. Exit 1 indicates invalid inputs, incompatible documents or an operational error. Capture prints the saved public document with `--json`. Comparison and planning print reports only. Redirects and terminal logs may expose project relationships.

### Filesystem compatibility

On a local Windows drive, checkpoint file handling accepts differences in ASCII letter case between the requested absolute path and the filesystem's canonical spelling. Both paths must identify the same object by nonzero device and file ID. Directory junctions and symbolic links are rejected. Use the canonical path for non-ASCII names. Network shares, short-name aliases and device paths are outside the supported scope. POSIX requires exact canonical spelling.

Checkpoint names still follow the lowercase grammar above. If a path check fails, verify the working directory, Git ignore rules and filesystem support before retrying with a new output name. Keep existing files and safety checks intact. The separate WASM artifact inspector retains its own exact path checks. Use canonical spelling when inspecting local contract artifacts.

## Checkpoint schema and trust

The only supported version is `sr007-checkpoint-1`. UTF-8 JSON is limited to 1 MiB. The existing 64 KiB blueprint and 16 KiB bindings limits apply at capture. Parsing rejects duplicate keys including escaped aliases, unknown fields, noncanonical values, inconsistent references, reordered samples and unsupported versions. Numeric ledger fields use bounded integers. Exact amounts in smallest units and account sequences use nonnegative decimal strings through signed 64-bit maximum. Do not convert them to JavaScript numbers.

| Field                                   | Meaning                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| project, network, startedAt, observedAt | Project and Testnet identity with local UTC start and end times to milliseconds. Separate reads never constitute an atomic ledger snapshot.                                                                                                                                                                                                                                                                                                                                                                                                                       |
| blueprint, blueprintDigest              | Normalized expected configuration in dependency order with sorted explicit dependencies. Lowercase SHA-256 of compact UTF-8 JSON of the canonical version-one provisioning plan returned by Core.                                                                                                                                                                                                                                                                                                                                                                 |
| samples                                 | One typed record per plan step. Account address, sequence, stroops and ledger where available. Asset ID references a derived classic identity. Eligible lines include identity, flags, balance, limit, liabilities, modification and sponsorship evidence. Contracts carry the local artifact hash separately from the observed address, executable, active instance and code evidence, modification heights and available live-through heights. Protocol records describe the account, line or initial instance batch. Null marks unavailable optional evidence. |
| resources, complete                     | Recomputed reconciliation summaries with IDs, types, dependencies, resolved classic identities, state, reason, blockers and completeness. Unsupported executables, skipped reads and unknown results can make a document incomplete. Completeness does not certify health, initialization or ownership.                                                                                                                                                                                                                                                           |
| digest                                  | Lowercase SHA-256 over compact UTF-8 JSON in Core serializer field order excluding digest and trailing newline. Import reconstructs this representation and compares every field. Use the exported parser for compatibility.                                                                                                                                                                                                                                                                                                                                      |

A checksum detects accidental changes. Anyone can recompute it over forged observations. Authenticate the source separately, verify the baseline against a trusted copy and repeat public inspection before decisions. The RPC provider and local clock remain trust assumptions. No maximum age implies freshness. Separate heights can disagree even during healthy ledger advancement. Missing active contract entries can be archived. A matching hash proves neither initialization nor who deployed a contract.

## Core API integrity

Use the same loaded copy of Core for capture, import and decisions. Both arguments to `compareCheckpoints(previous, current)` and `recoveryPlan(previous, current)` must be objects returned by `captureCheckpoint` or `parseCheckpoint`. Their signatures, the CLI syntax and the `sr007-checkpoint-1` wire format are unchanged. Core reconstructs the summaries from validated samples, freezes the entire evidence graph and tracks validated objects by identity. The runtime guard rejects plain objects, spreads, proxies, frozen copies and structured clones before producing a report.

For storage or transfer, serialize the checkpoint with `JSON.stringify` and pass the original JSON text to the receiving module's parser. Avoid parsing untrusted JSON elsewhere first because duplicate keys and numeric precision can be lost. Use the trusted adapter validators.

```js
import {
  parseCheckpoint,
  compareCheckpoints,
  recoveryPlan,
} from '@stellar-revive/core';
import { accountInspector } from '@stellar-revive/stellar-adapter';

const previous = parseCheckpoint(previousText, accountInspector);
const current = parseCheckpoint(currentText, accountInspector);
const drift = compareCheckpoints(previous, current);
const reviews = recoveryPlan(previous, current);
```

Treat checkpoints and evidence referenced by reports as read-only. Editing report-local annotations cannot alter future decisions. Do not use report objects as checkpoints. The runtime identity check establishes validation within this module instance. It cannot establish who observed the data, whether a supplied validator is honest or whether the observations remain current.

## Reading drift and action reports

Reports use version 1, baseline and current digests, timestamps and complete flags. They require matching projects and Testnet, with the earlier observation first. Rows follow the current dependency plan followed by removed resources in prior order. Each row includes before and after evidence. Configuration tracks additions, removals, bindings, dependencies and local artifact changes. Ledger comparison ignores ordinary observation height and protocol movement but preserves exact values, modification heights and TTL changes. Inspect the samples for protocol versions. A lower ledger or contradictory evidence at the same height produces unknown evidence. An elapsed previous TTL is flagged separately. There is no automatic reset detection.

Actions carry a stable `review:<resource-id>`, dependencies, blocking conditions, preconditions and a decision. Resolve identity conflicts first. A missing account calls for review of provisioning or creation. Balance and sequence changes only call for manual review. A classic asset is a code and issuer identity. A line needs its holder and issuer, and dependents need authorization. Contract dependencies never become ready from code evidence alone. Unknown or inconsistent observations block proposals. Unsupported executables need separate investigation. Local artifact failures and mismatches require verification. Removing configuration never proposes deleting resources.

Plans always mark submission history unchecked and execution disabled. Reconcile any uncertain submission and existing reservation independently using the original [attempt procedures](TRANSACTION_ATTEMPTS.md). Never infer a safe retry from an absent resource. Nothing in these commands signs, funds, reserves, releases, uploads, restores, creates or invokes anything. A blueprint cannot recover balances, keys, storage or transaction history. Full recovery and execution remain deferred.
