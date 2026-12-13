# Architecture

The CLI depends on core and the Stellar adapter. Core depends only on Zod, YAML and Node filesystem APIs. The adapter depends on the official Stellar SDK. Core has no dependency on Commander or Stellar; neither library imports the CLI.

Both `validate` and `plan` read a bounded YAML document through core. The strict schema, normalization and graph checks run together. Validation returns the blueprint and planning returns the ordered steps. The CLI formats either result. Neither path calls the adapter.

Core exports `parseBlueprint` for text, `loadBlueprint` and `loadPlan` for files, and `createPlan` for a parsed object. Direct `blueprintSchema.safeParse` callers receive the same semantic checks. See [planner internals](RESOURCE_PLANNER.md).

`doctor` → reject unsupported network → SDK getNetwork → compare Networks.TESTNET → SDK getHealth → report health.

Each package emits ESM JavaScript, declarations and source maps to its own ignored `dist` directory. TypeScript NodeNext matches native Node resolution; relative source imports use `.js`. Workspace exports refer to compiled output, avoiding source-only aliases that would fail at runtime. pnpm builds dependencies before consumers. Tests include actual compiled CLI subprocess behavior as well as injected RPC readers.

The SDK bounds the underlying HTTP request; an application deadline also bounds mocked or stalled readers. Requests are sequential so an identity mismatch never proceeds to health. No retries are hidden. Error categories are unsupported network, connectivity, timeout, identity mismatch, and unhealthy node. Account configuration does not imply account creation.

## Read-only inspection

The CLI loads the offline plan, reads a bounded public bindings file and injects the adapter into core. Core validates mappings using an injected checksum predicate. With no mappings, it skips RPC entirely. Otherwise the adapter checks Testnet identity before one bounded ledger query and returns results keyed by public address. Core associates the evidence with logical IDs. Pure reconciliation follows the existing plan order and tracks unresolved direct dependencies. The CLI renders the report and maps failures to exit codes.

The adapter and core share a structural TypeScript interface through the CLI. Neither package imports the other. Only doctor and inspect load the adapter at runtime. See [inspection](RESOURCE_INSPECTION.md) and [reconciliation](RECONCILIATION.md).
