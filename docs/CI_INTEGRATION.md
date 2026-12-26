# Offline environment checks in CI

For three observations, [recover-verify](RECOVERY_LIFECYCLE.md) preserves the strict baseline assessment alongside functional objectives. It has no advisory exit override.

Use `ci-check` to ask whether two public Testnet checkpoints justify continuing a build. It compares recorded evidence without a wallet, live access or a recovery executor. Use strict mode for a gate and advisory mode to publish findings while other checks continue.

## Run a synthetic review

Use Git, Node 24 and pnpm 10.34.10 from the repository root. Installation needs access to the locked packages or a populated local cache. Assessment itself is offline.

```sh
pnpm install --frozen-lockfile
node node_modules/pnpm/bin/pnpm.cjs build
node examples/ci/demo.mjs
```

The demo uses the [recovery fixtures](../examples/recovery/fixtures.mjs) with a fixed clock. It creates a disposable private Git workspace, verifies the created directory against its canonical path, saves public-only checkpoints and invokes the built CLI. Cleanup rechecks the directory identity. The full demonstration asserts expected policy outcomes and exits zero when they all match. For a single report, the example forwards the assessment exit code.

```sh
node examples/ci/demo.mjs --report healthy strict text
node examples/ci/demo.mjs --report missing-holder advisory json
node examples/ci/demo.mjs --report missing-holder strict markdown
```

The last invocation intentionally exits 2. Other cases are `missing-line`, `different-issuer`, `missing-code`, `missing-instance`, `incomplete`, `blocked`, `simulated-reset`, `unchanged-unhealthy` and `invalid`. The blocked case combines a missing line and instance. Unchanged-unhealthy compares the same missing-holder evidence twice. Invalid supplies a malformed checkpoint document under each policy.

## Use two existing files

```text
revive ci-check --checkpoint <baseline> --current <current> [--policy strict|advisory] [--format text|json|markdown]
```

With the local build, use the following invocation in a trusted Git workspace.

```sh
node apps/cli/dist/index.js ci-check --checkpoint .revive-checkpoints/before.json --current .revive-checkpoints/after.json --policy strict --format json
```

Both files must independently pass [SR-007 import and filesystem checks](ENVIRONMENT_RECOVERY.md). Supply authenticated, access-controlled inputs from the same project in observation order. Never allow an untrusted change to replace the trusted baseline or the assessor. No blueprint argument, bindings, RPC endpoint, output path or transaction options are accepted. Each option may appear once. Standard output contains one selected report with a final newline. Errors go to standard error without input values.

## Decision matrix

| Evidence                                                          | Policy                       | Assessment         | Pipeline | Exit |
| ----------------------------------------------------------------- | ---------------------------- | ------------------ | -------- | ---- |
| Healthy                                                           | strict (default) or advisory | healthy            | continue | 0    |
| Needs review                                                      | strict                       | attention-required | stop     | 2    |
| Needs review                                                      | advisory                     | attention-required | continue | 0    |
| Invalid or incompatible input, bad options or operational failure | either                       | no report          | fail     | 1    |

Health requires two complete checkpoints with the same canonical plan digest. Every resource needs positive evidence on both sides, no blockers, unchanged classification, no elapsed prior TTL flag and a no-action recommendation. Positive means account found, asset identity resolved, trustline authorized or expected code matched. Equal absence, unauthorized lines and equally incomplete reads cannot pass. Additions, removals, identity conflicts, changed balances or sequences, missing resources, incompatible ledger evidence within a comparison, unsupported state and unresolved prerequisites require review. A missing baseline observation cannot establish health.

Observation time, ordinary read-height progression and protocol movement alone are informational under SR-007. Modification ledger, TTL and public value changes remain significant. Regressing ledger heights and contradictory same-height observations can produce unknown findings. Clocks are taken from the inputs. No wall-clock freshness or archive availability check runs. The operator must establish freshness.

## Reports

Text is the default. A strict missing-holder report starts with the following summary.

```text
StellarRevive market / Testnet

attention-required — strict policy — stop (exit 2)
3 of 6 resources need attention. 2 blocked by dependencies.
Baseline complete, current incomplete.
```

The Markdown report uses a heading and table. This excerpt shows the missing account and a blocked dependent.

```markdown
| Resource             | Finding                         | Configuration | Ledger  | Evidence                              | Blocked by     | Review         |
| -------------------- | ------------------------------- | ------------- | ------- | ------------------------------------- | -------------- | -------------- |
| account:holder       | missing account-not-found       | unchanged     | missing | account-found to account-not-found    | -              | review-account |
| trustline:holder:usd | blocked unresolved-dependencies | unchanged     | blocked | trustline-authorized to holder-absent | account:holder | blocked        |
```

The following JSON excerpt selects decision fields for advisory mode.

```json
{
  "version": "sr008-ci-report-1",
  "policy": "advisory",
  "status": "attention-required",
  "pipeline": "continue",
  "exitCode": 0,
  "counts": { "total": 6, "attention": 3, "blocked": 2 }
}
```

### JSON schema

Consumers should check the version and read the complete object. The compact UTF-8 representation has fixed field order for identical validated inputs and options.

| Fields                                                         | Type and meaning                                                                                                                                        |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| version, project, network                                      | Strings. Version `sr008-ci-report-1`, logical project name and `testnet`                                                                                |
| policy, status, pipeline, exitCode                             | Three strings and a number from the decision matrix                                                                                                     |
| before, current                                                | Objects containing digest and blueprintDigest as lowercase SHA-256 hex strings, observedAt as UTC ISO time with milliseconds, and complete as a boolean |
| counts                                                         | Nonnegative integer total, attention and blocked counts. Blocked counts rows with unresolved dependency IDs and overlaps attention                      |
| resources                                                      | Array in current plan order followed by prior removals in prior order                                                                                   |
| mode, executable, submissionHistory, provenance, atomic, reset | Fixed values `advisory`, false, `unchecked`, `unauthenticated`, false and `not-inferred`                                                                |

Each row contains logical id and type, boolean attention, classification, configuration and ledger strings from SR-007, a reason, previous and current observation reasons (null when not configured), boolean previousTTLExpired, ordered blockedBy IDs, action and decision strings. Use [SR-007 semantics](ENVIRONMENT_RECOVERY.md#reading-drift-and-action-reports) to interpret the recommendation. Core's `assessEnvironment(before, current, policy)` accepts only checkpoints registered in the same Core instance. Re-import serialized data using parseCheckpoint. Comparison or report objects cannot serve as inputs.

## GitHub Actions example

[The example](../examples/ci/github-actions.yml.example) is outside workflow discovery. It is inactive. It uses read-only contents access, pinned actions, no persisted checkout credentials and a locked install. Two deterministic invocations prepare equivalent disposable fixtures for JSON and Markdown. The shell captures strict exit 2, verifies that the summary agrees, appends the Markdown to the job summary and returns the original policy exit code. A later step retains only synthetic JSON for one day. The missing-holder example deliberately fails the gate. Use healthy in both calls for a passing illustration. Operational errors must fail the job. Do not use a blanket success override.

Review any adoption separately. Use trusted runners, trusted code and separate artifact access policies. Never upload real checkpoints, print raw input diagnostics, interpolate untrusted output into shell commands or expose sensitive project relationships to public logs. A digest detects modification only relative to an authenticated reference. Checkpoint reconstruction does not establish origin. Reports omit public addresses and raw samples but retain names, hashes, timing and dependency information.

## Troubleshooting and limits

- Exit 1 means check argument spelling, project compatibility, timestamps, file safety, checksum and reconstructed evidence. Each file and the rendered report are bounded to 1 MiB each. Each checkpoint allows at most 400 samples. Use ignored, single-link files and private directory permissions. On Windows use a canonical local drive path. Avoid short paths and linked directories.
- Exit 2 means inspect the first affected resource and its blockers. Consult JSON for the previous and current reasons. Advisory exit 0 can still require attention.
- A missing entry does not prove a reset or failed submission. Matching code cannot establish initialization or ownership. Non-atomic reads cannot establish historical state. Independently reconcile prior submissions and reservations. No assessment authorizes funding, signing, deployment, invocation, balance restoration, retries or automatic repairs.
