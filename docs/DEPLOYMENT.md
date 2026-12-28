# Static hosting qualification

This is a local release procedure. Suman Pradhan must separately approve any upload, account configuration, publication or rollback. The site is independent, and the dashboard uses synthetic Testnet data. It never restores live ledger state.

## Reproduce locally

Use a clean checkout, Node 24.x (tested with 24.15.0) and pnpm 10.34.10. Run from the repository root in PowerShell or a POSIX shell. Installation may contact the package registry. With a prepared store, add `--offline` to the install command.

```sh
pnpm install --frozen-lockfile
pnpm pages:build
pnpm pages:preview
```

With the existing local runner, substitute `node node_modules/pnpm/bin/pnpm.cjs` for `pnpm`. Open the printed loopback URL. Stop with Ctrl+C. Preview reads the completed files once. Restart it after rebuilding. It models only this project's routes and header rules. It cannot verify edge redirects, TLS, compression, cache validators or CDN behavior.

The only distribution root is **apps/dashboard/pages/dist/**. Keep the sorted path, byte length and SHA-256 inventory at `apps/dashboard/.generated/pages-manifest.json` outside that directory. Compare independent clean builds before approving a release. Stop on any inventory discrepancy. Keep the build revision, manifest and verified archive together for rollback. Never include the directory wrapper, source, credentials, generated inputs, source maps or internal verification records. Retain licenses.md, including Inter and dependency notices.

## URL contract

The Pages mode builds two Vite entries with a root base and no implicit public folder. Assembly moves the HTML files and adds only reviewed static files. Use this distribution at the origin root. For subdirectories keep the existing relative `pnpm web:build` output, with the website under `site/` and dashboard at its parent. Do not mount the Pages ZIP under a prefix.

- Open `/`, `/#how`, `/#docs` or `/#start`. Fragments are browser state. An unknown fragment shows the site's unavailable view.
- Use `/dashboard/` directly, including for the embedded preview. For example, refresh `/dashboard/?view=Recovery%20Lab&lab=multi`. Do not strip query parameters or rewrite the dashboard to the homepage.
- [Pages normalizes HTML URLs](https://developers.cloudflare.com/pages/configuration/serving-pages/). No custom [redirect rules](https://developers.cloudflare.com/pages/configuration/redirects/) are necessary. Test directory and index aliases with encoded queries on the actual host before sharing. Local 308 responses model the destination and query only.
- The top-level 404.html prevents SPA fallback. Unknown paths should return HTTP 404. A valid path with an unknown dashboard selection is an application case.

## Host choice and limits

Prefer future owner-controlled [Direct Upload](https://developers.cloudflare.com/pages/get-started/direct-upload/) of the verified root ZIP using the Pages dashboard. This publishes the exact audited bytes and avoids repository access and provider build drift. The dashboard supports up to 1,000 files and 25 MiB per file. Wrangler takes a directory. [Free Pages limits](https://developers.cloudflare.com/pages/platform/limits/) include 20,000 files and 500 builds per month. Recheck quotas at approval time.

[Git integration](https://developers.cloudflare.com/pages/configuration/git-integration/) offers automatic builds and previews but adds repository permissions and publication triggers. Choose the project type deliberately. Direct Upload cannot switch to Git integration in place. Git projects can disable automatic builds and use Wrangler. If separately approved, use the monorepo root, no framework preset, `pnpm pages:build`, and the distribution directory above. Pin NODE_VERSION and PNPM_VERSION to the tested versions in the [build environment](https://developers.cloudflare.com/pages/configuration/build-image/). Verify frozen installation and byte equality independently. Never supply a wallet or signing credentials.

## HTTP and discovery policy

[Static headers](https://developers.cloudflare.com/pages/configuration/headers/) come from `_headers`. Same-origin frames and ancestors allow the showcase. Scripts, connections and fonts are local. Inline styles support graph positioning and the error page. Inline scripts, plugins, workers, form submission and base overrides are prohibited. Keep nosniff, no-referrer and capability restrictions. Clipboard writes need permission and a secure context. Manual selection remains available. Do not add a conflicting DENY rule or duplicate headers. No Functions are needed.

HTML entries request revalidation. Only content-hashed assets request year-long immutable caching. Unhashed notices, mark and robots use provider defaults. Confirm errors and aliases independently because edge rules may match the requested path. Require HTTPS with valid certificates before sharing. Defer HSTS and domain-wide settings until all affected hosts have been reviewed.

Robots permits crawling. Dashboard and error HTML request no indexing. Social titles and descriptions are local. Once the owner approves a stable HTTPS origin, review and validate its scheme and host, generate an absolute canonical homepage, og:url, an approved absolute social image and sitemap.xml at build time, then add the absolute sitemap reference to robots.txt. Exclude fragments, query variants, error pages and the demo. Avoid duplicate indexing across preview and custom domains.

## Owner checklist for a later authorized deployment

1. Verify the approved commit and release hashes, inspect the archive root and confirm the target project, branch, permissions and previous working production deployment. Record its ID. Keep previews private where required.
2. Only with separate authorization, select the approved Pages project and upload the reviewed release. Avoid analytics, injected scripts, broad rewrites and cache overrides.
3. Verify HTTPS, root navigation, all guided links, direct refresh, iframe, playback, keyboard, mobile menu and clipboard fallback. Inspect network requests, console, CSP, cache and MIME headers, 404 status and license availability. Compare decoded asset hashes with the manifest.
4. For a future custom domain, independently approve ownership, DNS and certificate changes. Validate the domain in Pages, confirm certificate issuance, test both hostnames and decide canonical redirects before changing metadata.
5. If assets fail, check root layout and stale HTML first. For a blank frame inspect CSP and origin. For missing scenarios inspect query preservation and rebuild trusted projections. Never bypass integrity failures.

## Rollback

Stop promotion on failure. With separate authority use [Pages rollback](https://developers.cloudflare.com/pages/configuration/rollbacks/) under Deployments to select the recorded previous successful production deployment and confirm rollback. Preview deployments cannot be rollback targets. If none exists, hold the launch and seek approval for a known-good release. Recheck routes, headers, asset hashes and the synthetic demo. Record IDs and outcomes. Reassess DNS and external settings separately.
