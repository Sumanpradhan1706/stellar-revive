# StellarRevive visual recovery dashboard

The [developer website](WEBSITE.md) links to this same dashboard. Optional view, market and lab query values select existing entries by exact name. The standalone dashboard remains available at the build root.

### Sharing a view

Copy the address after choosing a view or scenario. For example, open `/dashboard/?view=Compare&market=missing-holder` or `/dashboard/?view=Recovery%20Lab&lab=false-success` on the Pages preview. Use the same query on the standalone or nested `index.html`. Back, Forward and reload restore the view and scenario. Filters, open drawers and playback progress are temporary. Opening a Lab link never starts playback.

- Omit `view` for Overview. Market views default to Healthy. Recovery Lab uses `lab` and defaults to Multi. The original embedded tour's `view=Recovery%20Lab&market=healthy` remains a shorthand for that default.
- Entering the Lab from a Market plan opens its related example as described below. Other Market pages start the guided Multi example. Leaving the Lab carries its disrupted comparison as `market=lab:<id>` wherever a pair exists. Returning opens that exact Lab. The tampered case has no comparison, so navigating away starts a separate default Market demo.
- Empty, repeated, unknown or incompatible selections show **Scenario unavailable**. Choose **Open default demonstration** to replace the invalid link with Healthy Overview. Corrupt generated data still shows **Demo unavailable**. Only share public demo parameters. Unrelated query parameters and the fragment are retained.

Inspect the Market demonstration offline. No wallet, owner files or running Testnet services are required. The interface is an independent StellarRevive project. It does not represent an official Stellar service.

## Run locally

Use Node 24 (tested on 24.15.0, jsdom requires at least 24.15.0 on this line) and the repository's pnpm 10.34.10. From the repository root, with the local runner installed, use PowerShell.

```powershell
node node_modules/pnpm/bin/pnpm.cjs install --frozen-lockfile
node node_modules/pnpm/bin/pnpm.cjs build
node node_modules/pnpm/bin/pnpm.cjs --filter @stellar-revive/dashboard dev
```

Open the loopback URL printed by Vite, normally http://127.0.0.1:5173/. Stop with Ctrl+C. Dependency installation needs registry access. The application uses local assets and data. For production output inspection, use the following command after building.

```powershell
node node_modules/pnpm/bin/pnpm.cjs --filter @stellar-revive/dashboard preview
```

Keep both servers on loopback. The development server uses local module requests and hot reload. Use the production preview for bundle checks.

## Tour

- **Overview** shows the strict assessment, checkpoint completeness and observation time. The ring counts resources by category. The bar counts resources without and with strict attention. Missing and blocked are primary classifications and can also require review. Counts are not additive. Findings with fewer blockers appear first. Select a category or finding to investigate.
- **Resources** supports logical ID search, type and status filters, sortable columns, reset and a details dialog. Select a prerequisite or blocker to follow it. Escape dismisses the dialog. The current evidence and dependency finding can differ. A code match can coexist with a blocker.
- **Dependency Graph** draws planner edges from prerequisites to dependents. Select a node to highlight prerequisites, direct blockers and transitive downstream impact. Dashed edges indicate blockers. Pan the background, zoom, fit or reset. List offers the same selection and textual relationships for keyboard users. Graph editing and persistence are disabled.
- **About** covers the evidence model and limitations. Documentation links open GitHub only on explicit navigation.

Change Scenario to compare healthy, missing holder, different issuer, missing contract code, missing instance, incomplete evidence, simulated reset, blocked dependencies or missing trustline. Changing scenarios resets filters and selection. Try missing holder and follow the trustline to its account. Then choose incomplete evidence. Unknown reads remain unknown. Missing resources alone cannot establish a reset.

## From observation to verification

1. Start at Overview and inspect the healthy Market. Choose Missing holder. Open Compare and filter by Missing. Select the holder to see prerequisites and downstream resources. Jump to the graph to inspect the selected node.
2. Compare shows the baseline against itself for the initial attention count, then the current strict assessment against that baseline. Configuration and ledger changes appear separately. Live-until values are ledger numbers for the instance and code when available. Missing ledger evidence may coexist with dependency blocking. Filters can overlap. A timeout cannot prove absence.
3. Open Recovery Plan. Expand steps in planner order to inspect findings, operator guidance and links. Direct findings count attention rows without dependency blockers. No-action counts use the advisory action independently. Verify uncertain submissions, permissions and reservations before considering any real intervention.
4. Select **Lab · Multi-resource disruption**, then **Open recovery simulation**. Lab entries preserve their exact lifecycle evidence. Original Market scenarios open separately labelled related examples. Missing holder maps to missing-account, different issuer to conflict, simulated reset to multi and blocked to partial. These are demonstrations, not continuations of the original checkpoint.
5. Start paused. Use Next step, Previous step or any of the seven numbered stages. Play advances every 3.2 seconds for presentation only. Pause, restart or return to baseline without writing state. Switching the scenario or page clears playback. Tab to a control and press Enter or Space. Escape closes dialogs. The graph list works without a pointer. Reduced motion and manual inspection are supported.
6. In multi, the holder and issuer disappear, the USD identity depends on the issuer, the line is missing and Shop lacks its instance. The original blocked recommendations differ from the transitions after prerequisites resolve. A separate fixture grant follows line creation. Inspect the independent final read. All six functional objectives are met but four rows require review. Expand Review finding to see residual differences. Strict assessment still requires attention. Provisioning cannot restore balances, sequence or storage.

### Scenario guide

The [lifecycle matrix](RECOVERY_LIFECYCLE.md#walkthrough) documents all sixteen examples. Healthy needs no intervention. Missing account, line, code, instance and multi demonstrate functional repair with residual drift. Repeat reproduces multi. Conflict and incomplete preserve uncertainty. Failed prerequisite blocks downstream steps. Partial lacks issuer authorization. Unexpected introduces new code loss. Unchanged unhealthy begins with an unauthorized line. Interrupted stops pending work. False success loses the holder again before inspection. Tampered fails digest validation before planning. Checksum validation cannot establish provenance.

### Generated recovery evidence

The Node build writes ignored `.generated/recovery.json` and `recovery-reference.json`. The fixed market-recovery-1 document contains a deduplicated public row pool, nine Market comparisons and sixteen lifecycle entries. The canonical JSON plus LF has SHA-256 `a67beb7a011850de078a741af2e122923180512c630624fe818e05eb93c98f2e`. Recheck Core parity and obtain independent review before changing a commitment. A legitimate incomplete read is represented explicitly. A malformed projection instead makes the viewer unavailable.

## Architecture and trust

The workspace build orders Core and the adapter before the dashboard via development-only workspace links. The Node generator runs the existing SR-007 fixtures and the additional SR-008 missing-line case. It reimports checkpoint JSON through canonical Core validation, requests strict SR-008 assessment and advisory recovery planning, then projects resource summaries and dependencies into ignored `.generated/market.json`. Rebuild after changing Core or fixture code. Parity tests compare projections to actual strict reports and planner output.

The standalone dashboard dev, test and build scripts compile Core and the adapter in workspace order before generating fixtures. A preliminary root build is optional for these commands. All generated files remain ignored.

The generator checks the exact Market JSON including its final LF against the reviewed SHA-256 in `generate.mjs`. Changes require review of all nine strict assessments and ordered plans before changing that pin. The browser checks the entire projection against the generated reference, including every evidence field, list order, prerequisite, blocker and verdict. A mismatch displays Demo unavailable. Each validation returns detached data. This duplicates some bundled data to avoid maintaining a separate browser decision policy. The source, generator, reference and build chain are trusted. Structural equality cannot authenticate untrusted content or detect coordinated replacement of the bundle. There is no arbitrary file input, persistent store, network reader, application API, credential handling or action execution. Core uses Node filesystem and crypto facilities and is excluded from browser code. The adapter contributes address validation at generation time only.

Use the versioned CLI reports for independent three-checkpoint verification. This viewer cannot prove ownership, initialization, storage restoration, historical balances, transaction application, live readiness or checkpoint provenance. Later dashboard stages require separate review. Interactive playback uses only synthetic evidence. Live data and recovery execution are excluded.

## Verification

```powershell
node node_modules/pnpm/bin/pnpm.cjs lint
node node_modules/pnpm/bin/pnpm.cjs format:check
node node_modules/pnpm/bin/pnpm.cjs typecheck
node node_modules/pnpm/bin/pnpm.cjs test
node node_modules/pnpm/bin/pnpm.cjs --filter @stellar-revive/dashboard test
```

The dashboard uses the workspace TypeScript and Vitest tools. Strict source checking remains enabled. Only dashboard dependency declaration checking is skipped because React Flow 13 declarations conflict with exact optional properties. Component tests use jsdom with controlled dialog and resize shims. Check actual browser focus restoration, zoom and touch-sized layouts separately. Verify all seven pages from 360 to 1920 CSS pixels, use Tab, Enter and Escape, inspect the browser console and restrict requests to loopback. Automated checks do not establish accessibility certification.

The pinned local font is Inter under SIL OFL 1.1. Bundle license notices ship in `dist/licenses.md`. See the dashboard package manifest for all exact direct versions.
