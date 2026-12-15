# Architecture

The CLI depends on core and the Stellar adapter. Core uses Zod, YAML and Node built-ins. The adapter uses the official Stellar SDK and Node networking APIs. Neither library imports the CLI.

Both `validate` and `plan` read a bounded YAML document through core. The strict schema, normalization and graph checks run together. Validation returns the blueprint and planning returns the ordered steps. The CLI formats either result. Neither path calls the adapter.

Core exports `parseBlueprint` for text, `loadBlueprint` and `loadPlan` for files, and `createPlan` for a parsed object. Direct `blueprintSchema.safeParse` callers receive the same semantic checks. See [planner internals](RESOURCE_PLANNER.md).

`doctor` → reject unsupported network → SDK getNetwork → compare Networks.TESTNET → SDK getHealth → report health.

Each package emits ESM JavaScript, declarations and source maps to its own ignored `dist` directory. TypeScript NodeNext matches native Node resolution; relative source imports use `.js`. Workspace exports refer to compiled output, avoiding source-only aliases that would fail at runtime. pnpm builds dependencies before consumers. Tests include actual compiled CLI subprocess behavior as well as injected RPC readers.

The SDK bounds the underlying HTTP request; an application deadline also bounds mocked or stalled readers. Requests are sequential so an identity mismatch never proceeds to health. No retries are hidden. Error categories are unsupported network, connectivity, timeout, identity mismatch, and unhealthy node. Account configuration does not imply account creation.

## Read-only inspection

The CLI loads the offline plan, reads a bounded public bindings file and injects the adapter into core. Core validates mappings using an injected checksum predicate. With no mappings, it skips RPC entirely. Otherwise the adapter checks Testnet identity before one bounded ledger query and returns results keyed by public address. Core associates the evidence with logical IDs. Pure reconciliation follows the existing plan order and tracks unresolved direct dependencies. The CLI renders the report and maps failures to exit codes.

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
