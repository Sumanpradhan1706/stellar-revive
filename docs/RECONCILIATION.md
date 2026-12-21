# Reconciliation

The desired plan says what the project describes. Observations describe what a reader could establish. The pure `reconcile` function accepts that validated plan, observations, a deterministic public-address validator and optional trustline results keyed by logical ID. It performs no I/O, writes or sorting. It validates IDs, types, reason/state combinations, evidence, unique observations and unique public addresses.

The version 1 JSON report contains `project`, `network`, `mode` (read-only), `summary` (counts by observation state) and `resources` in plan order. Each row includes `id`, `type`, `state`, `reason`, `recommendation` and `blockedBy`. Bound accounts include `address`. Confirmed observations include `ledger`. Only present accounts include `balanceStroops`. No timestamps or raw error payloads are included.

| Evidence                                                   | Advice               |
| ---------------------------------------------------------- | -------------------- |
| Present account or authorized line with ready dependencies | keep                 |
| Confirmed absent and prerequisites present                 | recommend-provision  |
| Confirmed absent and prerequisites unresolved              | blocked-dependency   |
| Unknown or missing observation                             | blocked-unknown      |
| Resolved identity with present issuer                      | identity-resolved    |
| Unauthorized line with ready dependencies                  | review-authorization |
| Unbound identity or deferred reader                        | deferred             |

Ready resources include present accounts, resolved classic identities with a present issuer and authorized trustlines with coherent prerequisites. Each row names its unresolved direct prerequisites in `blockedBy`. A deferred resource keeps that recommendation even when blocked. For a physically present line, unresolved prerequisites take precedence over keep. Limited or missing authorization calls for review. See [classic asset guidance](ASSETS_AND_TRUSTLINES.md).

## Controlled test example

In the mixed-state test the reader returns a matching admin account with zero stroops and a confirmed absent customer at ledger 20. Issuer is unbound. Admin gets keep, customer gets recommend-provision and issuer gets blocked-unknown. The logical shopusd asset is deferred with issuer listed as a blocker. The trustline is deferred with both the customer and the asset listed. These are synthetic observations.

A classic asset definition has no generic creation entry. An issuer observation cannot establish issuance. Trustlines require separate evidence and contracts require archive-aware interpretation. [Contract inspection](CONTRACT_INSPECTION.md) distinguishes active instances and code from application state. [Single-account provisioning](ACCOUNT_PROVISIONING.md) requires a separate invocation with fresh evidence and explicit authorization for any funding request.
