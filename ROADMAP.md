# Roadmap

The target is a functional MVP over 14 days, followed by at least two years of genuine open-source maintenance. These are project goals, not promises of completed functionality.

1. SR-001: foundation, blueprint validation, initial CLI and read-only Testnet doctor.
2. SR-002: pure dependency-aware resource planning and a reviewable plan command, with no blockchain writes.
3. SR-003A provides read-only Testnet account inspection and advisory reconciliation.
4. SR-003B implements single-account Testnet preview, explicit Friendbot authorization and a local attempt guard. The owner [verified live funding and repeat execution](docs/VERIFICATION.md#owner-verification-on-december-14-2026) on December 14, 2026. Both hosted workflows passed and PR #1 merged, per the owner.
5. SR-004A adds unsigned preparation, external signature verification and a controlled lifecycle. The owner [completed verification on December 15, 2026](docs/VERIFICATION.md#owner-verification-on-december-15-2026). Independent static review approved pull request creation within the controlled Testnet-only scope. Hosted CI, live RPC interoperability, actual external signer compatibility and live submission remain unverified.
6. SR-004B requires separate approval for live submission, durable attempts and per-source sequence coordination.
7. Later owner-approved milestones include local networks, idempotency, Soroban deployment and interaction, checkpoints and recovery, CI integration for application environments, and a Next.js dashboard.
8. Longer term: optional deployment attestations and additional chain adapters.

Mainnet and production deployment remain outside the current scope. Dates and future architecture require owner review.
