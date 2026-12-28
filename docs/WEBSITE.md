# StellarRevive website

This local public-facing prototype introduces an independent Stellar Testnet toolkit. No site, hosting provider or domain has been configured. All interactive examples use synthetic public data and run offline once the local assets are available.

## From a fresh clone

Install Git, Node 24 (24.15.0 or later within 24.x) and pnpm 10.34.10. These commands work from the repository root in PowerShell or a POSIX shell. The first command can download packages. A fresh clone needs the pinned pnpm executable to bootstrap the local runner.

```sh
pnpm install --frozen-lockfile
node node_modules/pnpm/bin/pnpm.cjs web
```

Visit the loopback URL printed by Vite. The website command redirects the server root to `/site/`. Use Ctrl+C before switching servers. To run the dashboard independently use `pnpm --filter @stellar-revive/dashboard dev`. To test or preview the combined output use:

```sh
pnpm web:test
pnpm web:build
pnpm web:preview
```

The test command includes both browser interfaces. An ordinary recursive workspace build also includes both. To check a blueprint after `pnpm build`, run `node apps/cli/dist/index.js validate examples/minimal/revive.yaml`. Then run `node examples/recovery-lifecycle/demo.mjs multi` for the offline CLI walkthrough.

## Tour

Start with Healthy, Disrupted and Needs review to compare three independent Market examples. Follow the arrow to Compare. The walkthrough explains definition, capture, drift detection, dependency analysis, planning and verification. Choose a view and opt into the real same-origin dashboard preview or open it full size. In Getting started, follow the multi-resource example to the paused Recovery Lab. Step through to verification. All six objectives can pass with four resources requiring review. Try false success to see independent inspection reject a simulated effect.

Use Tab, Enter and Space on native controls. Escape closes mobile navigation and restores focus. Each graph node includes its prerequisites as readable text. No motion or autoplay is needed. The interactive preview has its own navigation and scroll area. Prefer the full-size link for narrow displays. Copy requires clipboard permission and a secure context such as loopback. On denial, select the visible command text.

## Architecture and publishing assumptions

The existing dashboard workspace owns a second Vite HTML entry and isolated React and CSS modules in `src/site`. Both share the reviewed Market model and local assets. The landing page imports the validated fixed Market projection. It derives edges and statuses from that model. Fixed diagram positions and captions only describe the reviewed six-resource example. The full dashboard and recovery projection load on explicit navigation or preview activation. No browser Core, filesystem, Stellar SDK or external application service is needed. The dashboard accepts allowlisted view, market and lab query values only for initial selection. Unrecognized values fall back to existing defaults. In-dashboard changes are transient. Reload restores the linked entry.

Keep the entire `apps/dashboard/dist` directory together. Serve its contents over HTTP under a directory prefix. The dashboard is `index.html` and the public entry is `site/index.html`. Support directory indexes with trailing slashes. Hash routes `#home`, `#how`, `#docs`, `#start` and `#local` need no server fallback. Unknown fragments show a return link. Relative assets and links permit nested prefixes. The local website redirect only applies to the website commands. A future host would choose a public entry and configure redirects, TLS, caching, MIME types, framing policy permitting the same-origin demo, security headers and any absolute canonical or social URLs after owner review. No service worker or disconnected first visit is provided.

## Trust and assets

Repository and documentation links require explicit navigation and a connection to GitHub. See [security](../SECURITY.md) and the [dashboard trust model](DASHBOARD.md). No analytics, wallets, uploads, owner files, RPC or live actions are used. A trusted build remains essential. A checksum cannot prove observation provenance. An unavailable projection requires rebuilding with the reviewed dependencies and investigating any digest mismatch.

The existing project mark and new diagram layout use the repository Apache-2.0 license. Local Inter Latin variable uses the SIL Open Font License. Lucide icons, React and dashboard dependencies retain their respective notices in the combined build's `licenses.md`. No extra dependencies, CDN fonts or third-party illustrations are needed.

## Static website release

For the separate origin-root distribution use [Pages preparation](DEPLOYMENT.md). This mode serves the site at `/` and the dashboard at `/dashboard/`. It leaves the relative development and nested-prefix layout above intact.
