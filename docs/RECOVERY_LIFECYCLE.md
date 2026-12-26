# Recovery lifecycle

Use three Testnet checkpoints to answer two questions. Which resource objectives are met now? What still differs from the trusted baseline? The CLI reads existing public evidence offline. The demonstration uses only in-memory synthetic observations. Neither path can perform recovery.

## Walkthrough

After installing the workspace dependencies, build once and try the multi-resource case.

```sh
node node_modules/pnpm/bin/pnpm.cjs build
node examples/recovery-lifecycle/demo.mjs multi
node examples/recovery-lifecycle/demo.mjs false-success markdown
node examples/recovery-lifecycle/demo.mjs missing-account json
node examples/recovery-lifecycle/demo.mjs
```

The market starts with three accounts, USD, a holder trustline and a shop contract. The model removes the holder, issuer, line and instance. Inspection captures the disruption. The planner proposes account reviews first. The model assigns new fixture balances of 50 stroops and sequences of 1 to the two accounts. The asset resolves again. The line starts at zero with no authorization. A separate synthetic issuer grant enables the downstream contract objective. The fixture recreates the expected instance with existing synthetic code. Each effect triggers a new inspection and plan. A final independent read sees six met objectives. Strict CI still requires attention because the account, line and instance observations differ. This is partial overall with zero external writes.

| Scenario                        | What to check                                                                         |
| ------------------------------- | ------------------------------------------------------------------------------------- |
| healthy                         | No actions, strict healthy                                                            |
| missing-account                 | Existence with different monetary history                                             |
| missing-line                    | New line and explicit fixture approval                                                |
| multi                           | Ordered dependency resolution described above                                         |
| missing-code / missing-instance | Separate synthetic upload and creation paths                                          |
| conflict                        | Different issuer, no replacement                                                      |
| failed-prerequisite             | Failed account stops downstream work                                                  |
| incomplete                      | Unknown issuer evidence stays unknown                                                 |
| partial                         | Line exists without authorization, contract blocked                                   |
| unexpected                      | New missing code during final inspection                                              |
| unchanged-unhealthy             | Equally unauthorized evidence fails the baseline objective                            |
| interrupted                     | Current and remaining steps stop                                                      |
| false-success                   | A provisioned holder disappears before verification. Final inspection rejects success |
| tampered                        | Digest rejected before session creation                                               |
| repeat                          | Two independent runs of multi produce identical JSON                                  |

The demo exits successfully when expected outcomes hold, including expected failures. Select one report-producing scenario for JSON or Markdown. The tampered case produces only a rejection message.

## Offline verification

```sh
revive recover-verify --checkpoint .revive-checkpoints/before.json --disrupted .revive-checkpoints/disrupted.json --current .revive-checkpoints/after.json --format json
```

Use the built entry point `node apps/cli/dist/index.js` in place of `revive` during development. All three files pass protected file access and canonical SR-007 import. Use the same project, Testnet and blueprint digest throughout. Times may tie and must never decrease. All pairs go through SR-007 comparison. Ledger regressions and inconsistent same-ledger evidence identified by that comparison are invalid. Reads are non-atomic. Gaps and conflicts can prevent comparison. A timestamp alone cannot prove freshness or causality.

Text is the default. JSON and Markdown use lowercase `json` and `markdown`. Human formats encode unsafe characters as Unicode code points. Output including newline is capped at 1 MiB. Exit 0 requires satisfied objectives, strict healthy and no remaining review. Exit 1 means invalid arguments, unsafe or incompatible input, excessive output or operational failure. Exit 2 means partial or unresolved. Only completed assessments emit reports. No execute, session input or approval option exists.

## Session model

Core `beginRecovery(baseline, disrupted)` requires registered immutable checkpoints. The frozen in-memory `sr009-recovery-session-1` contains version, id, mode (observational or synthetic), project, network, baseline and disrupted references, executable false and planner-ordered steps. Each reference contains digest, blueprintDigest, observedAt and complete. Steps contain id, type, initial action, dependencies, blockedBy, decision and preconditions. SHA-256 of the UTF-8 JSON array of session version, CI report version, mode and the two ordered checkpoint digests identifies the session. Identical inputs share an ID. A private WeakMap binds the actual session object to validated evidence. Copies, rehashed summaries, serialized sessions and supplied action lists confer no authority. Reimport checkpoints to reconstruct a session. `verifyRecovery(session, current)` validates current evidence and computes an immutable observational report.

## Transitions

Only the example uses the internal synthetic cursor. It issues one frozen ticket in dependency order. The current plan determines the action after each read. Missing supported resources with valid baselines and prerequisites become pending. Only pending tickets accept simulate with reinspection or fail without an effect. Observed completion becomes simulated, requires-review or failed according to fresh evidence. No-action, blocked, unsupported, unresolved and requires-review tickets accept observe with unchanged evidence. Interrupt stops the current and remaining steps. Foreign, stale or reused tickets, attempts to skip steps, caller-declared success and premature or repeated finish are rejected. No retries. Failed or unavailable prerequisites propagate through dependencies. Final verification compares evidence independently of transition history. History can prevent success and cannot establish it.

## Objectives

- Accounts require the expected identity and presence. Balances and sequences remain visible as drift reasons. No private keys, liabilities or prior balances are restored.
- A classic asset is its issuer and code. Re-resolve it after provisioning. There is no separate asset operation.
- Trustlines require holder and issuer prerequisites and explicit authorization. Creation alone leaves review outstanding.
- Contracts require matching executable evidence. The demo pins a synthetic shop address and artifact hash, with separate code and instance availability. No real WASM is installed. A match cannot prove initialization, application state, storage or ownership.
- Unsupported executables, missing baseline observations, uncertain submissions and conflicts require independent investigation. Only the four missing-resource review actions have synthetic effects. No ledger reset, historical restoration or accepted transaction can be inferred.

## Report schema

`sr009-recovery-report-1` JSON has stable planner ordering. The session carries classification and original references. The current reference identifies the independently supplied post-state. Fields are public summaries, without addresses or raw samples.

- version, session, current, status, simulation, strictStatus, objectivesMet and exitCode identify the assessment. Status is satisfied, partial (some objectives met with outstanding review) or unresolved (failure, interruption or no met objectives). Simulation is none for CLI observations, otherwise verified-synthetic, incomplete, failed or interrupted. objectivesMet describes functional evidence alone. strictStatus retains SR-008 healthy or attention-required without adjustment.
- counts gives total, satisfied, blocked, failed and review. Failed counts failed objective results. Review can overlap satisfied.
- resources contains id, type, objective, result and blockedBy. Results are satisfied, blocked, unverifiable, unsupported, conflict, requires-review or failed. original and post are the two SR-008 strict resource summaries against baseline with configuration, ledger, observation reasons, attention, previous TTL expiry, blockers and advice. sinceDisruption is the third comparison classification.
- identityReview and disruptionReview preserve intervening conflicts and evidence gaps. review flags operator attention. functionalResolution marks a previously flagged objective now met without outstanding disruption barriers. resolved means the original finding cleared completely. newFinding marks newly flagged resources. transition is null for observational verification or records ticket id, refreshed action, outcome and blockedBy.
- advisoryOnly is true, externalWrites is zero, submissionHistory is unchecked, provenance unauthenticated, reset not-inferred and atomic false. Verify sources independently. A digest alone cannot authenticate evidence. Keep even public reports private where project names or dependency graphs are sensitive.

## Live prerequisites

Future live work needs separate owner authorization, verified current identities and artifacts, fresh inspection, independent approval, submission and reservation reconciliation, signing and transaction safety review, and separate application-state verification. This milestone includes no live qualification, automatic execution or dashboard.
