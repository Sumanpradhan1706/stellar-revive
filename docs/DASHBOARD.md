# StellarRevive visual recovery dashboard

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

## Architecture and trust

The workspace build orders Core and the adapter before the dashboard via development-only workspace links. The Node generator runs the existing SR-007 fixtures and the additional SR-008 missing-line case. It reimports checkpoint JSON through canonical Core validation, requests strict SR-008 assessment and advisory recovery planning, then projects resource summaries and dependencies into ignored `.generated/market.json`. Rebuild after changing Core or fixture code. Parity tests compare projections to actual strict reports and planner output.

The standalone dashboard dev, test and build scripts compile Core and the adapter in workspace order before generating fixtures. A preliminary root build is optional for these commands. Both generated files remain ignored.

The generator checks the exact Market JSON including its final LF against the reviewed SHA-256 in `generate.mjs`. Changes require review of all nine strict assessments and ordered plans before changing that pin. The browser checks the entire projection against the generated reference, including every evidence field, list order, prerequisite, blocker and verdict. A mismatch displays Demo unavailable. Each validation returns detached data. This duplicates some bundled data to avoid maintaining a separate browser decision policy. The source, generator, reference and build chain are trusted. Structural equality cannot authenticate untrusted content or detect coordinated replacement of the bundle. There is no arbitrary file input, persistent store, network reader, application API, credential handling or action execution. Core uses Node filesystem and crypto facilities and is excluded from browser code. The adapter contributes address validation at generation time only.

Use the versioned CLI reports for independent three-checkpoint verification. This viewer cannot prove ownership, initialization, storage restoration, historical balances, transaction application, live readiness or checkpoint provenance. Later dashboard stages require separate review. Neither live data nor interactive recovery is part of this stage.

## Verification

```powershell
node node_modules/pnpm/bin/pnpm.cjs lint
node node_modules/pnpm/bin/pnpm.cjs format:check
node node_modules/pnpm/bin/pnpm.cjs typecheck
node node_modules/pnpm/bin/pnpm.cjs test
node node_modules/pnpm/bin/pnpm.cjs --filter @stellar-revive/dashboard test
```

The dashboard uses the workspace TypeScript and Vitest tools. Strict source checking remains enabled. Only dashboard dependency declaration checking is skipped because React Flow 13 declarations conflict with exact optional properties. Component tests use jsdom with controlled dialog and resize shims. Check actual browser focus restoration, zoom and touch-sized layouts separately. Verify all four pages from 360 to 1920 CSS pixels, use Tab, Enter and Escape, inspect the browser console and restrict requests to loopback. Automated checks do not establish accessibility certification.

The pinned local font is Inter under SIL OFL 1.1. Bundle license notices ship in `dist/licenses.md`. See the dashboard package manifest for all exact direct versions.
