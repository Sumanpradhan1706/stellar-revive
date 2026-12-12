# Security

SR-001 is a development foundation, not production infrastructure. Only Stellar Testnet read operations are supported. No private keys are accepted or needed, and no signing, funding, or transaction submission exists.

Blueprints use strict schemas, bounded file reads, and YAML without aliases or explicit tags. Parse errors do not echo YAML content. Unknown property names and network response error bodies are not printed. File paths are shown to help diagnose missing files; do not put secrets in filenames. Names in valid blueprints are public configuration.

The RPC endpoint is fixed to HTTPS Testnet, its passphrase is checked, and requests have bounded timeouts. Passphrase checking verifies what the HTTPS endpoint reports; it is not independent consensus verification. No telemetry or analytics is installed.

Do not post secrets or exploit details in public issues. Use a private vulnerability report to the repository owner if the future hosted repository enables it; otherwise arrange a private channel with Suman Pradhan before sharing details. No public security contact or hosted reporting channel has been established yet. Only the current development branch is maintained at this stage; no support SLA is promised.

Ignored files include local environment files, keys, local execution state, dependencies, build outputs and coverage. Ignore rules are not a substitute for reviewing changes before committing. Dependency audit results and verification limits are recorded in docs/PROJECT_STATUS.md.
