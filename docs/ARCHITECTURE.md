# Architecture

The [SR-011 website](WEBSITE.md) is a distinct HTML entry in the dashboard workspace. It shares the validated Market reader and uses an opt-in same-origin dashboard frame. The public entry has no recovery engine or backend.

## SR-010 visual boundary

[apps/dashboard](DASHBOARD.md) is a private workspace. A Node build step obtains public summaries from Core and synthetic readers. React renders bundled data with local interaction state. Browser modules never import Core, CLI or the Stellar adapter.

Core owns [recovery sessions](RECOVERY_LIFECYCLE.md), planner-ordered transitions and independent verification. The CLI reads protected checkpoints and renders bounded reports. Only the example mutates an in-memory market. The adapter supplies public identity validators.

## SR-008 offline CI

Core's `assessEnvironment` consumes the SR-007 recovery plan and its validated comparison once, checks health on both sides and projects resource findings into a versioned report. The CLI uses the existing protected reader and imports with only the adapter's public address validators. It renders the whole bounded report before writing stdout. No live inspector, transaction service, journal or clock enters this decision. The [example](CI_INTEGRATION.md) shares deterministic synthetic observations with SR-007.

## SR-007 public observations

The CLI owns bounded reads, no-replacement checkpoint publication and rendering. The adapter supplies a per-capture inspector that records public sequence and protocol metadata through existing Testnet reads. Core shares observation collection with `inspect`, rebuilds the version-one plan and reconciles typed evidence on both capture and import. Comparison walks the new dependency order then prior removals. Planning consumes the same comparison without a signer, dispatch callback, journal or reservation service. The [offline example](ENVIRONMENT_RECOVERY.md) supplies synthetic observations outside the CLI.

The CLI depends on core and the Stellar adapter. Core uses Zod, YAML and Node built-ins. The adapter uses the official Stellar SDK and Node networking APIs. Neither library imports the CLI.

Both `validate` and `plan` read a bounded YAML document through core. The strict schema, normalization and graph checks run together. Validation returns the blueprint and planning returns the ordered steps. The CLI formats either result. Neither path calls the adapter.

Core exports `parseBlueprint` for text, `loadBlueprint` and `loadPlan` for files, and `createPlan` for a parsed object. Direct `blueprintSchema.safeParse` callers receive the same semantic checks. See [planner internals](RESOURCE_PLANNER.md).

`doctor` → reject unsupported network → SDK getNetwork → compare Networks.TESTNET → SDK getHealth → report health.

Each package emits ESM JavaScript, declarations and source maps to its own ignored `dist` directory. TypeScript NodeNext matches native Node resolution; relative source imports use `.js`. Workspace exports refer to compiled output, avoiding source-only aliases that would fail at runtime. pnpm builds dependencies before consumers. Tests include actual compiled CLI subprocess behavior as well as injected RPC readers.

The SDK bounds the underlying HTTP request; an application deadline also bounds mocked or stalled readers. Requests are sequential so an identity mismatch never proceeds to health. No retries are hidden. Error categories are unsupported network, connectivity, timeout, identity mismatch, and unhealthy node. Account configuration does not imply account creation.

## Read-only inspection

The CLI loads the offline plan, reads a bounded public bindings file and injects the adapter into core. Core validates mappings using an injected checksum predicate. With no mappings, it skips RPC entirely. Otherwise the adapter checks Testnet identity before the account batch and again before an eligible trustline batch. Both use the same bounded ledger reader. Each batch has at most 100 keys. Account results are keyed by public address. Trustline results carry the logical ID and verified holder, code, issuer and representation.

The planner resolves [classic identities](ASSETS_AND_TRUSTLINES.md) from validated public bindings. Trustline results must match those identities and both prerequisite ledgers. Conflicting heights produce unknown status with the independently observed state and height. This makes no atomic snapshot or issuance claim. Core associates the evidence with logical IDs. Pure reconciliation follows the existing plan order and tracks unresolved direct dependencies. The CLI renders the report and maps failures to exit codes.

The adapter and core share a structural TypeScript interface through the CLI. Neither package imports the other. Doctor, inspection, provisioning and the transaction commands load the adapter at runtime. See [inspection](RESOURCE_INSPECTION.md) and [reconciliation](RECONCILIATION.md).

## Single-account provisioning

1. CLI loads the existing plan and bounded bindings. Commander supplies an invocation-only confirmation boolean. The CLI injects the inspector, funding adapter and local attempt store.
2. Core `provisionAccount` validates bindings and reads fresh evidence for the selected account. A present account returns immediately, before checking the reservation. Unknown state blocks funding. For confirmed absence, preview checks reservation availability without writing.
3. Authorized execution after confirmed absence exclusively creates and syncs a local reservation through `localAttempts`. Core rechecks Testnet identity and absence, rejects stale evidence and verifies that the reservation is intact before requesting funding.
4. The adapter sends at most one Friendbot request per invocation. Core records the response separately from later read-only observations. A newer ledger can confirm presence without proving transaction attribution. The reservation remains in place. See [limits and recovery](ACCOUNT_PROVISIONING.md).

Planning stays offline and inspection remains read-only. No workspace dependencies changed.

## SR-004A transaction boundaries

- `packages/core/src/transactions.ts` resolves names through the existing plan and bindings, checks evidence and reconstructs the preparation. `lifecycle.ts` verifies before the authorization gate and bounds the injected transport.
- `packages/stellar-adapter/src/accounts.ts` reads account XDR and a same-ledger header. `transaction.ts` owns SDK construction, canonical round trips, Testnet hashing and Ed25519 verification. `lifecycle.ts` handles controlled RPC message validation.
- `apps/cli/src/transactions.ts` implements the file provider and exclusive preparation output. `apps/cli/src/lifecycle.ts` binds the SR-004A verifier and controlled transport.

See [external signing](TRANSACTION_SIGNING.md) and [lifecycle states](TRANSACTION_LIFECYCLE.md).

## SR-004B

The CLI in `apps/cli/src/creation.ts` loads bounded inputs, selects the fixed gateway and supplies `journal.ts` as the storage implementation. A controlled invocation supplies all network functions independently and has no fallback to the live requester. Core `creation.ts` owns preflight, authorization, dispatch and reconciliation. Core `attempts.ts` validates the append-only state machine. The Stellar adapter owns account and ledger decoding, fixed HTTPS requests and transaction evidence checks. Its raw write exchange remains private.

Each observation asks for both account keys at once. The returned ledger must match the independently fetched header. The same source directory coordinates aliases and projects. See [journal guarantees and limits](TRANSACTION_ATTEMPTS.md).

### SR-004B-R1

The trusted adapter identifies a one-ledger advance only after decoding the paired account response and validating the independent header. Its local error classifier supplies structured evidence to core. An arbitrary thrown message cannot enable reacquisition. Core checks policy, timing and continuity, controls a single shared read budget and never passes a split sample to reservation or dispatch. The CLI prints the same bounded fields in human and JSON reports. [Closure](PRE_DISPATCH_CLOSURE.md) remains outside the executable state machine.

## SR-004C

The v1 planner resolves one asset by exact code and classic issuer address. Adding a holder identifies a trustline. Inspection, selection and submission share this resolution. Inspection remains advisory. The CLI passes an explicit limit to core only for a selected ChangeTrust.

Core validates a versioned intent, operation-specific evidence and the common fee, time and holder policy. The adapter encodes one SDK operation and round-trips the canonical envelope. The verifier rebuilds either supported artifact. The original SR-004A controlled lifecycle remains CreateAccount-only.

For [ChangeTrust](TRUSTLINE_CREATION.md), the adapter reads holder, issuer and line together before checking the header. The issuer must exist and the line must be absent. Core uses the existing reservation, dispatch and reconciliation functions for either operation. The adapter checks the result union against the signed operation type. A separate observation reports subsequent line state without affecting confirmed history.

## SR-005

The isolated Cargo workspace owns the [payment contract](SOROBAN_CONTRACTS.md). Only a release WASM file crosses into the demo. CLI selects a declared resource. Core checks file identity and module structure, hashes bytes and reconciles contract evidence. The adapter alone interprets Stellar contract StrKeys and ledger XDR. It requests instance and code separately with a fresh identity check each time. Inspection can compare a local hash but never marks the application ready. [Bound contract reads](CONTRACT_INSPECTION.md) have no write transport or journal dependency.

## SR-006A/B

[Deployment preparation](DEPLOYMENT_PREPARATION.md) composes the v1 plan, public bindings and an independent strict intent. Core checks dependencies, snapshot identity, source policy and preparation records. The Stellar adapter checks network evidence, XDR, a narrow source-account authorization tree and the independently reconstructed transaction. Core and the adapter enforce the same release and constructor checks from [the shared deployment policy](../packages/deployment-policy.mjs). This checked-in ESM module and its type declarations are shared by workspace source and compiled output. Keep the module alongside both workspace packages. The CLI coordinates reads, checks expiry and reuses exclusive artifact publication. The classic operation union remains separate.

## SR-006C

[Deployment execution](DEPLOYMENT_EXECUTION.md) keeps approval, evidence comparison, state transitions and reconciliation decisions in core. The CLI reads bounded artifacts, verifies Git exclusions and supplies the existing source journal. Only the Stellar adapter interprets host functions, resource data, transaction metadata and ledger entries. Classic and Soroban share the bounded HTTPS exchange and canonical RPC parser. The deployment read path permits only history queries through that exchange. The write path has no live socket. The public coordinator supplies no dispatch callback.

## SR-006D

The [isolated host probes](SOROBAN_HOST_INTEROPERABILITY.md) use a separate test-only Cargo workspace. Rust emits host XDR and TTL evidence. Test code checks the conversion into controlled simulation replies and drives the existing CLI. Production imports neither the runner nor the bridge.

The [R4A/B harness](SOROBAN_RPC_INTEROPERABILITY.md) runs outside all production workspaces. A Node coordinator invokes a loopback client inside one isolated container per protocol. Its unsigned XDR comparisons are independent of both the released Testnet validator and R3 host gate. No transaction sender is connected.

## Visual recovery lifecycle

The Node generator shares the [SR-009 runner](../examples/recovery-lifecycle/scenarios.mjs) with the CLI example. It projects strict assessments, ordered prerequisites and final objective evidence into an indexed pool of public rows. Compare and Recovery Plan also support the original Market pairs. The [Lab](DASHBOARD.md) is a lazy React view of transition history. It does not operate on the synthetic world directly. The scenario and page key bound the lifetime of playback timers.
