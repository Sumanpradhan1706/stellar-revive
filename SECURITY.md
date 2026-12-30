# Security

The [website](docs/WEBSITE.md) serves fixed synthetic evidence. Preview framing is same-origin and opt-in. External GitHub links require user navigation. Copy buttons write only visible, fixed command text on request. Never submit secrets in issue reports.

The [dashboard](docs/DASHBOARD.md) is a loopback-only synthetic viewer. Do not expose development servers, replace fixtures with owner files or treat a green summary as permission to write. No browser wallet, upload, transport or transaction capability is provided.

`recover-verify` reads three protected public checkpoints offline. Validate provenance separately. Session IDs and synthetic successes grant no authority. The [simulation](docs/RECOVERY_LIFECYCLE.md) uses fixed in-memory fixtures only.

## Environment reports

Run [CI checks](docs/CI_INTEGRATION.md) using independently authenticated inputs and trusted code. Never give untrusted PR jobs access to private checkpoints. Reports expose project names, dependency relationships, times and digests. Restrict logs, summaries and artifact access. The example uses synthetic evidence only. Advisory success may still require operator attention. No CI policy authorizes a write.

Treat [checkpoints](docs/ENVIRONMENT_RECOVERY.md) as sensitive public metadata. Project names, relative WASM paths, account relationships, balances and contract identities can disclose activity. Keep `.revive-checkpoints/` private and Git-ignored. Never include secrets in names or paths. Use a trusted working directory and private filesystem permissions. Authenticate the baseline independently. Its SHA-256 can be recomputed by anyone. Plans never inspect submission history or authorize retries. Preserve every outstanding reservation.

StellarRevive is development software for Testnet only. The two write paths are [explicit Friendbot funding](docs/ACCOUNT_PROVISIONING.md) and guarded transaction submission for [CreateAccount](docs/ACCOUNT_CREATION.md) or [ChangeTrust](docs/TRUSTLINE_CREATION.md). Public addresses prove neither ownership nor account existence. Use only authorized disposable Testnet identities. There is no private signer. The fixed Testnet sender requires explicit authorization and the original hash in addition to signature verification.

Treat signed XDR as usable authorization until expiration. Keep both artifacts private under the ignored `.stellar-transactions/` directory in a trusted checkout with restricted filesystem permissions. Git ignore rules cannot prevent forced staging, backups or access by other processes. Retain the original file digest separately, review the decoded body in the external signer and never paste an envelope into diagnostics. Verification does not grant permission to submit. See [signing boundaries](docs/TRANSACTION_SIGNING.md).

Restrict write access to the checkout and artifact directory using local ACLs or permissions. The CLI checks directory and file identities, rejects links on input and checks for changes during reads. Path checks cannot fully exclude races with a hostile local writer on Windows or POSIX. A crash can leave an ignored temporary file or an extra link. Verification refuses multiply linked inputs. No cleanup of owner artifacts is automatic.

Keep a trusted working directory and protect its ignored .revive folder. Preserve reservations even on timeout or Testnet reset. An external writer or another state directory can race the command. Never retry an uncertain request or share raw responses. Review ambiguous outcomes with the owner. Only public addresses go to Friendbot. Use no credentials in inputs or command arguments.

Blueprints use strict schemas, bounded file reads, and YAML without aliases or explicit tags. Parse errors do not echo YAML content. Unknown property names and network response error bodies are not printed. File paths are shown to help diagnose missing files; do not put secrets in filenames. Names in valid blueprints are public configuration.

The RPC endpoint is fixed to HTTPS Testnet, its passphrase is checked, and requests have bounded timeouts. Passphrase checking verifies what the HTTPS endpoint reports; it is not independent consensus verification. No telemetry or analytics is installed.

Do not post secrets or exploit details in public issues. Use a private vulnerability report to the repository owner if the future hosted repository enables it; otherwise arrange a private channel with Suman Pradhan before sharing details. No public security contact or hosted reporting channel has been established yet. Only the current development branch is maintained at this stage; no support SLA is promised.

Ignored files include local environment files, keys, local execution state, dependencies, build outputs and coverage. Ignore rules are not a substitute for reviewing changes before committing. Dependency audit results and verification limits are recorded in docs/PROJECT_STATUS.md.

## Transaction writes

Keep the ignored [transaction journal](docs/TRANSACTION_ATTEMPTS.md) private and intact. Never reset or switch state roots after an uncertain send. Checksums detect accidental damage only. Other applications, local administrators and separate machines may bypass cooperative coordination. Submitting after review requires an independent owner decision. Missing history or timeout calls for read-only reconciliation and operator review.

The fixed transaction gateway posts only to `https://soroban-testnet.stellar.org`. Transaction requests are limited to 8 KiB and replies to 512 KiB. Each exchange has an eight-second deadline. There are no redirects, automatic write retries, arbitrary endpoints or raw response logs. The earlier account observation header limit remains 8 MiB.

The trusted boundary includes the CLI parser and dependency wiring, installed packages, system clock, TLS trust store, Git and a private local filesystem. Only the CLI binds the native HTTPS requester. Preview and reconciliation disable writes in that connector. Confirmed execution enables one send after the application checks. Library callers that supply their own connector, journal or verifier control those dependencies. This design cannot constrain arbitrary code running inside the process.

Keep the state root and its ancestors under exclusive local control. Ignore rules provide neither confidentiality nor protection from forced staging. An interrupted reservation claim requires owner investigation. Never discard records to resolve a conflict. The owner verified Testnet preparation, external signing and preview. The issuer attempt remains blocked. Never treat a diagnostic, an expired authorization or a missing record as permission to unlock. [Pre-dispatch closure](docs/PRE_DISPATCH_CLOSURE.md) is a proposal only.

## ChangeTrust

Use an exclusively controlled holder. A positive ChangeTrust can update a line created in the interval between observation and execution. Even a matching source sequence cannot exclude changes made by transactions using a different transaction source. Do not authorize if another signer, wallet or pending operation could affect that holder. The two absence checks reduce this risk without eliminating it. Recheck the observed limit and authorization independently after confirmation. Successful inclusion does not prove creation, issuance or usability.

Both operations contend for the same Testnet source journal. Install compatible readers and writers together. Never switch branches or state directories to bypass a claim. Treat unknown extensions, conflicting ledgers, an unavailable issuer or changed issuer flags as reasons to stop. All ChangeTrust evidence so far comes from controlled fixtures.

## Soroban

Only inspect artifacts from trusted local directories. See [path and verification limits](docs/WASM_ARTIFACTS.md). A digest identifies bytes. Establish build provenance separately. Contract inspection sends public ledger keys to Testnet and treats RPC as a trusted source of observations. It offers no state proofs. Hash equality cannot establish application readiness, deployer authority, funding or restoration. The [sample](docs/SOROBAN_CONTRACTS.md) uses administrator and payer authorization for public records. Never put sensitive data into identifiers or events. No deployment submission or direct contract invocation is available.

[Deployment preparation](docs/DEPLOYMENT_PREPARATION.md) sends unsigned XDR, including WASM or constructor arguments, to the fixed Testnet simulator. Use only public inputs. Require the independently trusted payment hash, expected contract address and same source and administrator. Keep preparation digests and transaction hashes independently. Protect signed envelopes as live authorizations. Existing source claims remain binding. Preparation neither checks nor acquires a reservation. Never use an artifact to bypass an existing claim.

[Deployment preview](docs/DEPLOYMENT_EXECUTION.md) reads the shared source history and sends only the unsigned body for enforced simulation. The live sender is disabled in source. Keep every cooperating process on a v4-capable build in the same trusted workspace. A missing response or expired signature cannot release a source. Preserve the historical Admin claim. Reconciliation may append a local terminal decision after validating trusted Testnet evidence. Keep journal snapshots private even though they exclude signatures.

Run the [isolated host probes](docs/SOROBAN_HOST_INTEROPERABILITY.md) only with disposable state. The evidence selector exists solely in tests. No host report may change signed resources, authorize dispatch or close an attempt. Keep Application Control enabled. The production coordinator has no dispatch callback and the deployment socket always throws.

## Recovery Lab

Playback changes the visible stage only. Neither control labels nor successful objectives confer authorization. Trust the reviewed build chain and synthetic fixtures only. Never substitute owner checkpoints. Recheck historical submissions, identity, authorizations and reservations independently. The browser has no adapter, upload or transaction port.

## Static website release

The [static release policy](docs/DEPLOYMENT.md) restricts the distribution to reviewed browser files. Keep the dashboard and website on one trusted origin. Never publish the workspace, generated evidence or private runtime directories.
