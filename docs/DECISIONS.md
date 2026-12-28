# Decisions

## SR-011 local public entry

Keep separate page modules in one Vite build. Sharing the exact toolchain, font, mark and pinned Market model avoids a second importer and duplicate fixture generation. Relative assets, explicit index links and fragment navigation support static directory hosting without a rewrite service. See [website routing](WEBSITE.md).

## SR-010 stage 1

Use [Vite and React](DASHBOARD.md) for this static viewer. A server framework is unnecessary. Keep the authoritative planner, checkpoint registration and recovery decisions in Node. Project validated synthetic fixtures at build time to avoid browser filesystem or crypto polyfills. No active workflow change.

## SR-009 evidence and effects

Keep session identity process-local through a private registry and expose no session import. Require one blueprint across three observations. Keep functional evidence and strict CI separate so a reprovisioned account can exist while sequence drift still requires review. Only synthetic examples apply effects. See [lifecycle](RECOVERY_LIFECYCLE.md).

## SR-008 pipeline decisions

Keep evidence status independent of the pipeline decision. Strict is the default. Advisory permits attention but cannot suppress validation or operational errors. An unchanged resource still needs positive evidence in both checkpoints. Use the established comparison and recovery rules through the planner. Expose only selected logical fields in [CI reports](CI_INTEGRATION.md), keep fixtures outside production code and keep the example outside workflow discovery.

## SR-007A/B/C public checkpoints

The owner approved the public, read-only subset of checkpoints for SR-007. The earlier SR-009 deferral still applies to full recovery. Preserve blueprint version 1. Version the evidence separately and rebuild the expected plan, observations and derived summaries on import. Use exact decimal strings and retain per-read ledger heights. Keep the integrity checksum separate from authentication. Require independent review of identities, archives and uncertain submissions. No inference of reset, ownership, transaction outcome or authorization follows from these observations.

## SR-001 — 2026-12-12

- Use a small pnpm workspace and plain TypeScript builds instead of Nx, Turborepo or a bundler: three packages do not need additional orchestration.
- Use Node 24 LTS, ESM and strict NodeNext throughout. TypeScript 5.9.3 fits typescript-eslint 8.75.0's declared peer range (<6.1); the registry's newest TypeScript 7 does not. ESLint 9 was replaced with supported ESLint 10 after its registry deprecation warning.
- Pin pnpm 10.34.10 and direct dependencies, with a generated lockfile. A local pnpm dev dependency permits nested scripts on the owner's Windows machine where native global pnpm is blocked. No global software or security policy was changed.
- Choose Zod and yaml instead of handwritten validation or a permissive YAML loader. Strict objects, no aliases/tags, limited bytes and limited account count reduce ambiguity and resource abuse. Version 1 accepts only Testnet; local network identity and endpoint configuration await a future task.
- Keep parsing/loading in core and network inspection in the adapter; CLI handlers only orchestrate and display results. No generic orchestration abstraction is invented before planning exists.
- Use the official SDK's getNetwork/getHealth methods with an 8-second request timeout and application deadline. Compare the Testnet passphrase before requesting health. Normalize protocol version to text because installed SDK declarations use string while official RPC examples show numbers.
- Use deterministic Vitest mocks plus compiled CLI subprocess tests. Keep live Testnet out of CI. Build and typecheck tests without disabling strictness or skipping library checks.
- Keep all packages private until owner-approved publishing. Preserve existing .vscode settings and leave Git initialization/commits to owner review.

## Authoritative references consulted

- [pnpm installation and Node compatibility](https://pnpm.io/installation)
- [Stellar networks and Testnet endpoint](https://developers.stellar.org/docs/networks)
- [Stellar SDK RPC API](https://stellar.github.io/js-stellar-sdk/reference/network-rpc/)
- [getNetwork RPC response](https://developers.stellar.org/docs/data/apis/rpc/api-reference/methods/getNetwork)
- [YAML document options and alias controls](https://eemeli.org/yaml/)
- [checkout v6](https://github.com/actions/checkout/tree/v6), [setup-node v6](https://github.com/actions/setup-node/tree/v6), [pnpm setup v4](https://github.com/pnpm/action-setup/tree/v4)

Package versions, engines and peer ranges were checked using `npm view`; installed SDK declarations were inspected to verify APIs and timeout units. Final execution results belong in PROJECT_STATUS.md.

## Verification outcome

All local checks passed with 50 deterministic tests. Live Testnet identity and health were verified separately with network permission. Frozen-lockfile installation passed. Initial compiler errors were corrected using SDK types and a YAML visitor object guard; strictness was retained. Hosted CI and Linux/macOS execution remain unverified. No Git initialization, commit, publication or future functionality was authorized or performed.

## SR-002

- Extend version 1 because the new collections are optional. Empty arrays simplify consumers. The original object equality test now checks these defaults too.
- Keep graph checks in core so direct schema users and both commands reject the same invalid references and cycles. A discriminated step union pairs each intent with its configuration. A classic asset only resolves a code and issuer.
- Use adjacency lists and Kahn's algorithm with a minimum scan instead of a heap or graph dependency. At 400 vertices the quadratic bound is manageable. Use Kosaraju's passes to distinguish cyclic groups from blocked nodes. See [limits and cost](RESOURCE_PLANNER.md).
- Normalize portable paths lexically. Filesystem checks require an execution context and would make planning depend on local artifacts.
- Keep JSON free of volatile fields. A silent package runner or the built CLI avoids pnpm banners. Keep the project version at 0.1.0.
- Git attributes use LF with automatic binary detection, explicit WASM protection and CRLF for Windows command files. Existing tracked files already had LF.

## SR-003A

- Preserve blueprint v1 and keep previously known public addresses in a separate strict JSON document. Check decoded member names before using parsed values because JSON.parse silently keeps the last duplicate. A 16 KiB limit accommodates 100 compact mappings.
- Send at most 100 keys in one read after checking Testnet identity. This stays below the [documented 200-key cap](https://developers.stellar.org/docs/data/apis/rpc/api-reference/methods/getLedgerEntries) and provides one observation ledger. Discard the batch on contradictory data.
- Use built-in fetch for raw JSON-RPC with the shared HTTPS endpoint and 8-second timeout. SDK 17.5.0 normalizes omitted or null entries to an empty array and getAccountEntry masks failures. Require explicit entries to confirm absence. Keep SDK checksum, key construction, passphrase and XDR decoding. Preserve bigint balances as decimal stroop strings.
- Empty bindings request zero lookups. Exit 0 allows unbound and deferred rows, 1 covers bad input or wrong network identity, and 2 signals incomplete RPC results. Keep recommendations advisory. No state store, credential handling or provisioning was added.
- Load the adapter on demand to keep offline commands independent of SDK initialization. No dependency or workspace graph changes.

## SR-003B

- Accept only owner-supplied public bindings. Keep authorization in one CLI invocation and require a fresh Testnet lookup. Reuse the planner and inspector. Reject duplicate wire fields, non-200 responses, unexpected result fields and mismatched random RPC IDs before interpreting an empty list. Previously a constant ID and last-value JSON parsing could hide mismatches or contradictory fields.
- Use Node HTTPS on a dedicated connection for one [Friendbot GET](https://developers.stellar.org/docs/build/guides/transactions/create-account). No automatic redirects or retries. Treat every response as insufficient proof of transaction attribution. Follow [Testnet rate-limit guidance](https://developers.stellar.org/docs/networks).
- Prefer a conservative immutable reservation to rewriting or expiring an uncertain record. Exclusive creation uses network and address across logical names. A false block after interruption requires operator review. A present account always skips. Keep full checkpoints for SR-009.
- Report later ledger presence separately from the response. No confirmed transaction attribution is available. Keep ambiguous results nonzero. See the [decision table](ACCOUNT_PROVISIONING.md).
- Final safety review added a second identity and account read after reservation, followed by record verification. Keep the reservation on any failure. An uncertain funding response exits 3 even if later presence is observed.
- Keep the presence check ahead of reservation handling. In the [December 14 demonstration](VERIFICATION.md#owner-verification-on-december-14-2026), the repeat execution saw the account at ledger 6242438 and returned without a request. The owner confirmed that the reservation remained on disk. This demonstrates a skip on presence. Separate controlled tests exercise the local guard when absence persists. Neither establishes distributed exactly-once execution.

## SR-004A

- Use an external file provider to keep signing credentials outside the application. Require the original artifact digest because the Stellar hash omits logical names and observation metadata. Rebuild the transaction because an internally inconsistent artifact must fail even with a matching file digest.
- Limit preparation to one master-key CreateAccount with no encumbrances. Read the [latest ledger header](https://developers.stellar.org/docs/data/apis/rpc/api-reference/methods/getLatestLedger) for reserve and fee policy. Hardcoded reserve assumptions can become stale. Accept the raw header and the history wrapper only after validating the hash.
- Separate authorization from verification. Inject RPC exchange for controlled lifecycle tests and defer live submission until attempts and sequence ownership survive crashes. Refuse speculative retries after ambiguous outcomes.
- Keep transaction files in an ignored directory separate from Friendbot state. Require Git and a trusted working directory to reduce accidental publication. Use temporary-file sync and exclusive hard-link creation because a direct write can expose a partial result and rename may overwrite existing files.
- Bind verification and RPC decoding at composition time. Permit only an evidence reader override in CLI tests and raw simulated RPC responses in the controlled lifecycle. Recheck expiry immediately before dispatch.

## SR-004B

- Recheck the blueprint and bindings on submission. The Stellar hash alone cannot identify a logical project. Preserve explicit digest, confirmation and hash checks.
- Publish a complete numbered directory for each state change. A mutable lock with a timeout could discard evidence or allow replay after process death. Coordinate by source address on Testnet and advance only after matching ledger confirmation and a fresh higher sequence.
- Store public metadata and a digest of the exact signed envelope. This permits historical comparison after expiry without persisting an executable signature. A different envelope for the same body remains unresolved.
- Use one dedicated HTTPS connection per transaction exchange with no redirect or retry. Accept safe integer and canonical decimal timestamps because SDK declarations and wire representations differ. Unsupported responses remain uncertain.
- Place staging outside the committed source tree. Require a separate exclusive claim for every reservation. An interrupted claim can require manual investigation, but a missing published reservation cannot silently free the source while its claim remains.
- Retain the inclusion close time in terminal records. A later observation of that same ledger must have the same time. Delay the signed body until TLS authentication and a final local time check.

## SR-004B-R1

- Reject broad transport retries and mixed ledger evidence. Only an authenticated Testnet endpoint reporting a validated one-ledger advance permits a complete fresh read. Both inspection stages share two extra reads and 24 seconds. Write attempts remain single-use.
- Add v2 only for newly diagnosed blocks. Rewriting v1 would invalidate prior checksums and erase the distinction between observation and inference. The block remains absorbing.
- Keep recovery design-only. The historical attempt lacks independent proof of the executing build and storage continuity. See [eligibility](PRE_DISPATCH_CLOSURE.md).

## SR-004C-1

- Resolve the v1 asset code and issuer at inspection time. Keep the offline plan stable. An asset identity can satisfy a dependency when the issuer is present, without counting the definition as an issued asset.
- Use separate bounded account and trustline batches so a rejected line response leaves validated account evidence intact. Require matching heights before giving actionable line advice. This costs a second identity check and can return incomplete results across a ledger close.
- Reconstruct the ledger key from returned XDR. Recheck the public tuple in core to reject evidence reused across binding changes. Keep exact amounts as decimal strings of ten-millionths. The v1 blueprint has no desired limit.
- Keep inspection read-only. No advisory recommendation authorizes execution.

## SR-004C-2 and SR-004C-3

- Keep blueprint v1 and the default CreateAccount selectors. Require an explicit positive decimal limit with `--operation change-trust`. An SDK default maximum could authorize more exposure than intended.
- Bind the exact tuple, issuer flags and header to the v2 preparation. Pin source authority and issuer policy at submission. Require a third base reserve and reject encumbered holders. Never generalize the fee and balance rules into a weaker common minimum.
- Use the existing sequence coordinator and one v3 journal shape for all ChangeTrust states. A second operation-specific lock could admit two conflicting transactions. Existing v1 and v2 checksums remain stable.
- Separate transaction attribution from subsequent line evidence. An exact operation result can survive a later change in the limit or authorization. The protocol permits updates, so require exclusive holder control even after checking absence twice.
- Decode the optional RPC ledger extension separately from the SDK data union. Preserve unavailable sponsorship when the extension is missing.

## SR-005

- Keep the [payment sample](SOROBAN_CONTRACTS.md) in its own locked Cargo workspace. Select a patched SDK 27 release with a matching official example lock and CLI generation. Hosted Linux provides the official release pipeline without changing Windows policies.
- Require both principals to attest to the exact receipt. A payer alone could otherwise take arbitrary identifiers and expand persistent storage. Only the administrator sets the positive amount.
- Preserve v1 and resolve WASM relative to the blueprint. A separate offline command makes missing artifacts explicit while planning remains independent of build state.
- Keep optional contract bindings inspection-only. Avoid widening accepted input for authorized writes. Separate instance and code requests retain the existing 512 KiB cap and expose ledger changes. Matching bytes leave application dependencies unverified.

## SR-006C

- Use the existing Testnet source claim for both deployment operations and classic transactions. Save the unsigned snapshot for bounded recovery by hash without a signing file.
- Require enforced simulation of the exact reviewed body. Changed fees, authorizations or footprint require new independent preparation.
- Separate ledger inclusion and verified metadata from later resource observations. Preserve the claim on conflicting or insufficient history.
- Keep production dispatch disconnected at both the coordinator and socket until real-host evidence and owner review. See [execution boundaries](DEPLOYMENT_EXECUTION.md).

## SR-006A/B

- Keep v1 blueprints and classic signing schemas unchanged. Use a [separate versioned intent](DEPLOYMENT_PREPARATION.md) and independently retained file and transaction hashes.
- Pin the reviewed payment release. Restrict constructor authorization to the deployer as administrator, a single creation root and its exact constructor child. Other credentials require a separate review.
- Prepare upload and creation separately. Require fresh matching active code before creation. Fail closed on ledger changes, restore suggestions and footprint expansion.
- R1 separates the pinned module's declared environment 27.0 from the reviewed Testnet operation protocols 27 and 30. Require one matching version from source through simulation. Store it in `sr006-prepared-2` and reject the earlier unversioned observation. No migration or inferred protocol.
- Use canonical account extension counters under CAP-0033. An outer sponsorship descriptor can veto an observation. Its omission cannot establish eligibility. See the [evidence policy](DEPLOYMENT_PREPARATION.md#protocol-and-sponsorship-evidence).
- Preserve the shared source reservation boundary. No new journal, closure, signing or dispatch route is introduced.

## SR-006D

Pin one matching host and simulator per protocol in the [isolated host probes](SOROBAN_HOST_INTEROPERABILITY.md). Compare recording and enforcing runs on identical snapshots and preserve both estimates. Leave exact resource equality and all approval and terminal policies unchanged. Core application and actual RPC evidence remain separate gates.

## SR-006D-R3

Approve [Option B](RESOURCE-POLICY-PROPOSAL.md#sr-006d-r3) for isolated validation only. Freeze the first enforcement estimate after one identical pre-sign repeat. Keep authorization reconstruction, exact preview equality, fee ceilings, independent signatures, source reservations and terminal evidence rules intact. An experiment cannot authorize a release or change how any existing preparation or journal is interpreted.

## SR-006D-R4A/B

Keep [private RPC simulation](SOROBAN_RPC_INTEROPERABILITY.md) in an independent workflow and test-only directory. Select protocol-specific image digests, verify Core and RPC binaries and start only isolated services with a synthetic genesis source. Never invoke the transaction-based settings upgrade. Require unchanged client ceilings, explicit enforcement, independent unsigned reconstruction and current-run evidence. Block positive creation pending an authorized active-code fixture. Production gates, reservation behavior and schemas remain unchanged. [R4C](RPC_APPLICATION_PROPOSAL.md) requires separate authorization.

## SR-006D-R5 enforcement-based unsigned preparation

Adopt the bounded resource selection rule from R3 for [new preparations](DEPLOYMENT_PREPARATION.md#sr-006d-r5). Native recording underestimated instructions for both operations on both protocols. Private RPC upload estimates also changed price. Discovery supplies the exact authorization tree. The first enforcement supplies final limits. A second enforcement on the independently reconstructed body must agree exactly. Preserve all semantic checks and reject drift at signed preview. Store a distinct version so historical bytes retain their original meaning. The prototype stays test-only.

This decision covers local preparation and verification. Both production dispatch blocks remain mandatory. R4C-2 genuine private application remains deferred. No admission, accounting or deployment conclusion follows.

## SR-010D/E/F

Retain the original Market pin and use a separate commitment for comparison and lifecycle data. Require full ordered JSON equality against a generated reference. Keep intentionally rejected evidence separate from a corrupt bundle. Share the synthetic runner and leave the Core cursor, strict policy and checkpoint validation unchanged. Only the final inspection supplies post-state evidence in the viewer. The timeline does not interpolate observations.
