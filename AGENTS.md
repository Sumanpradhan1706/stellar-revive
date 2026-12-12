# Agent rules

Suman Pradhan owns architecture approval, credentials, commits, publishing and deployments.

- Follow the current task scope; inspect existing code before editing.
- Respect docs/DECISIONS.md. Document architectural changes and obtain owner approval for changes beyond authorized scope.
- Preserve user work. Never expose secrets or request private wallet keys.
- Never use Mainnet without an explicitly approved future scope. SR-001 allows only Testnet read operations.
- Never fabricate functionality, connectivity, or test results.
- Use current authoritative technical documentation and package metadata.
- Add relevant deterministic tests for implemented features. Keep live connectivity separate.
- Never create artificial work solely for bounty programs.
- Do not push, publish, deploy, or commit without owner approval.
- Report unresolved problems and limitations clearly.
- Keep strict TypeScript, minimal dependencies, and meaningful package boundaries.
