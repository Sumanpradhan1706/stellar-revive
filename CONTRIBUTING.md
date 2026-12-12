# Contributing

Discuss scope and architecture changes with Suman Pradhan before implementation. Read AGENTS.md and docs/DECISIONS.md. Use Node.js 24 and the pinned pnpm version; install with `pnpm install --frozen-lockfile`.

Keep changes focused, add meaningful deterministic tests, and update documentation. Run `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm test`, and `pnpm build`. Run live `pnpm revive doctor --network testnet` separately and report the real result. Do not add credentials or Mainnet operations.

Describe the concrete problem, resulting behavior, and actual validation in proposed changes. Owner approval is required before commits, pushes, publishing or deployments by agents. Contributions are under Apache-2.0. Do useful maintenance; never manufacture activity for bounty programs.
