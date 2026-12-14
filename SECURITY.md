# Security

StellarRevive is development software for Testnet only. The sole write path is [one explicitly confirmed Friendbot request](docs/ACCOUNT_PROVISIONING.md) after fresh absence and durable reservation. Public addresses prove neither ownership nor account existence. Use only authorized disposable Testnet identities. StellarRevive handles public identities and verifies externally supplied signatures. It has no built-in transaction sender or private signer.

Treat signed XDR as usable authorization until expiration. Keep both artifacts private under the ignored `.stellar-transactions/` directory in a trusted checkout with restricted filesystem permissions. Git ignore rules cannot prevent forced staging, backups or access by other processes. Retain the original file digest separately, review the decoded body in the external signer and never paste an envelope into diagnostics. Verification does not grant permission to submit. See [signing boundaries](docs/TRANSACTION_SIGNING.md).

Restrict write access to the checkout and artifact directory using local ACLs or permissions. The CLI checks directory and file identities, rejects links on input and checks for changes during reads. Path checks cannot fully exclude races with a hostile local writer on Windows or POSIX. A crash can leave an ignored temporary file or an extra link. Verification refuses multiply linked inputs. No cleanup of owner artifacts is automatic.

Keep a trusted working directory and protect its ignored .revive folder. Preserve reservations even on timeout or Testnet reset. An external writer or another state directory can race the command. Never retry an uncertain request or share raw responses. Review ambiguous outcomes with the owner. Only public addresses go to Friendbot. Use no credentials in inputs or command arguments.

Blueprints use strict schemas, bounded file reads, and YAML without aliases or explicit tags. Parse errors do not echo YAML content. Unknown property names and network response error bodies are not printed. File paths are shown to help diagnose missing files; do not put secrets in filenames. Names in valid blueprints are public configuration.

The RPC endpoint is fixed to HTTPS Testnet, its passphrase is checked, and requests have bounded timeouts. Passphrase checking verifies what the HTTPS endpoint reports; it is not independent consensus verification. No telemetry or analytics is installed.

Do not post secrets or exploit details in public issues. Use a private vulnerability report to the repository owner if the future hosted repository enables it; otherwise arrange a private channel with Suman Pradhan before sharing details. No public security contact or hosted reporting channel has been established yet. Only the current development branch is maintained at this stage; no support SLA is promised.

Ignored files include local environment files, keys, local execution state, dependencies, build outputs and coverage. Ignore rules are not a substitute for reviewing changes before committing. Dependency audit results and verification limits are recorded in docs/PROJECT_STATUS.md.
