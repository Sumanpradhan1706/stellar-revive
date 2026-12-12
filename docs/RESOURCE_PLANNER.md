# Offline resource planner

Run `pnpm revive plan examples/payment-demo/revive.yaml` to preview the order. No step runs. The output makes no claim about current blockchain state.

## From YAML to steps

1. Core reads a bounded YAML file and checks strict field types. It inserts empty optional collections and strips a leading `./` from artifact paths.
2. Normalization gives resources namespaced IDs and collects implicit and explicit prerequisites. For example, the shopusd definition needs account:issuer.
3. The graph indexes steps by ID. Each adjacency list goes from prerequisite to dependent. The dependency arrays stored on steps provide the reverse direction. An unknown ID, duplicate ID or self-edge fails before sorting.
4. Kahn's algorithm counts outstanding prerequisites (indegree). Pick the smallest ready ID, append it and decrement the counts of its dependents. A count reaching zero makes that resource eligible immediately. Repeat until no ready resources remain.
5. The CLI formats the resulting steps. Validation runs the same pipeline and discards the plan.

Both ready selection and dependency sorting compare ASCII IDs by UTF-16 code units without locale rules. Zod emits fields in schema order. The plan omits file locations of blueprints, clocks and random values. Equivalent declaration orders serialize identically.

## Cycles

If Kahn leaves unresolved vertices, Kosaraju's two depth-first passes find strongly connected components in that remainder. The first records finishing order along outgoing edges. The second follows prerequisites in reverse finishing order. Each group of two or more mutually reachable IDs is cyclic. Remaining singletons are blocked because self-edges were already rejected. Diagnostics sort each group by ID for consistent reporting. Group order does not represent an edge path.

For example, when a requires b, b requires a and c requires b, the error lists `[contract:a, contract:b]` together and lists `contract:c` separately as blocked.

## Limits and cost

Four collections of 100 resources bound V at 400. With at most 16 explicit dependencies per contract there are at most 2,000 edges E (100 issuer, 200 trustline, 100 deployer and 1,600 explicit). These limits retain the original account cap, bound recursion and keep a simple ready-set scan practical for demos. The 64 KiB input limit applies independently.

With bounded IDs and average constant-time maps, building adjacency lists costs O(V + E). Sorting dependency arrays costs O(E log(D + 1)) with maximum indegree D ≤ 17 under comparison sorting. Scanning ready IDs for every selection costs O(V²) worst case. Processing edges costs O(E). The optional SCC passes cost O(V + E) plus O(V log V) diagnostic sorting. Overall graph work is O(V² + E) under these limits with O(V + E) space, including traversal stacks. This excludes YAML parsing and output formatting.

## JSON interface

Build first with `pnpm build`. For scripts use either command below. Ordinary pnpm script banners may otherwise precede JSON.

```sh
node apps/cli/dist/index.js plan examples/payment-demo/revive.yaml --json
node node_modules/pnpm/bin/pnpm.cjs --silent revive plan examples/payment-demo/revive.yaml --json
```

A successful process writes one JSON object and a newline. Failures write diagnostics to stderr and exit nonzero. The object contains numeric plan `version` 1, `project`, `network` testnet, `mode` offline and ordered `steps`. Each step includes its ID, type, intent, sorted dependencies and validated config. Explicit dependencies are folded into dependencies and omitted from config.

```json
{
  "id": "asset:shopusd",
  "type": "asset",
  "intent": "resolve-asset",
  "dependencies": ["account:issuer"],
  "config": { "name": "shopusd", "code": "SHOPUSD", "issuer": "issuer" }
}
```

`resolve-asset` identifies a classic asset logically. It never issues tokens. The other intents, `ensure-account`, `ensure-trustline` and `deploy-contract`, describe possible future operations. No RPC lookups, signing, execution, checkpoints or WASM reads occur.
