# Roadmap

The target is a functional MVP over 14 days, followed by at least two years of genuine open-source maintenance. These are project goals, not promises of completed functionality.

1. SR-001: foundation, blueprint validation, initial CLI and read-only Testnet doctor.
2. SR-002: pure dependency-aware resource planning and a reviewable plan command, with no blockchain writes.
3. SR-003A provides read-only Testnet account inspection and advisory reconciliation.
4. SR-003B implements single-account Testnet preview, explicit Friendbot authorization and a local attempt guard. The owner [verified live funding and repeat execution](docs/VERIFICATION.md#owner-verification-on-december-14-2026) on December 14, 2026. Both hosted workflows passed and PR #1 merged, per the owner.
5. SR-004A introduced [external signature verification](docs/TRANSACTION_SIGNING.md). The owner verified it on December 15, 2026 and confirmed all six hosted checks passed. PR #2 merged at `6ac29f0`.
6. SR-004B implements [guarded Testnet submission](docs/ACCOUNT_CREATION.md), durable attempts, local source coordination and read-only reconciliation. The owner verified signing and preview. Execution blocked with zero requests. R1 adds diagnostics and bounded read-only reacquisition. R2 [pre-dispatch closure](docs/PRE_DISPATCH_CLOSURE.md) is deferred and requires separate approval. PR #3 merged at `2b60d80` and the feature, PR and merged main checks passed. Successful live guarded submission remains unverified.
7. SR-004C-1 adds [classic asset identity and read-only trustline inspection](docs/ASSETS_AND_TRUSTLINES.md). SR-004C-2 prepares and verifies one externally signed ChangeTrust. SR-004C-3 shares [guarded execution and reconciliation](docs/TRUSTLINE_CREATION.md) with account creation. Controlled tests cover both. PR #4 merged at `77b89fb` with nine successful hosted jobs. Live execution remains unverified.
8. SR-005 provides a [Soroban payment-record example](docs/SOROBAN_CONTRACTS.md), offline WASM integrity checks and read-only contract evidence. PR #6 and merged main passed all eight hosted jobs.
9. SR-006A/B adds [deployment planning, simulation and signature verification](docs/DEPLOYMENT_PREPARATION.md). [SR-006C](docs/DEPLOYMENT_EXECUTION.md) implements guarded execution under controlled testing, shared source reservations and hash-based reconciliation. Genuine transaction application and independent review still block live deployment. Later owner-approved milestones include local networks, idempotency, Soroban deployment and interaction, checkpoints and recovery, CI integration for application environments, and a Next.js dashboard.
10. SR-006D adds [isolated host probes](docs/SOROBAN_HOST_INTEROPERABILITY.md) and a separate CI workflow. R3 verified native execution. [R4A/B](docs/SOROBAN_RPC_INTEROPERABILITY.md) separates isolated infrastructure and unsigned RPC simulation from future R4C application evidence. All require independent review.
11. SR-007A/B/C adds [public checkpoints, drift detection and advisory recovery plans](docs/ENVIRONMENT_RECOVERY.md). Full restoration, execution and reset detection remain deferred.
12. SR-008A/B/C/D adds [offline CI assessment, reporting, an inactive workflow example and a synthetic demo](docs/CI_INTEGRATION.md). Hosted adoption requires separate review.
13. SR-009A/B/C/D covers [synthetic recovery and offline verification](docs/RECOVERY_LIFECYCLE.md). Live qualification remains deferred.
14. SR-010A/B/C adds a [local visual dashboard](docs/DASHBOARD.md) for synthetic environment summaries, resource inspection and dependency exploration.
15. SR-010D/E/F adds offline comparison, advisory plans and a guided synthetic recovery lab. Live integration remains outside this milestone.
16. SR-011A/B/C/D provides the [local website and developer tour](docs/WEBSITE.md). Hosting requires separate review.
17. Longer term goals include optional deployment attestations and additional chain adapters.

Mainnet and production deployment remain outside the current scope. Dates and future architecture require owner review.
