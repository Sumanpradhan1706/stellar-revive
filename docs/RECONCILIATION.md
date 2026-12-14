# Reconciliation

The desired plan says what the project describes. Observations describe what a reader could establish. The pure `reconcile` function accepts that validated plan, observations and a deterministic public-address validator. It performs no I/O, writes or sorting. It validates IDs, types, reason/state combinations, evidence, unique observations and unique public addresses.

The version 1 JSON report contains `project`, `network`, `mode` (read-only), `summary` (counts by observation state) and `resources` in plan order. Each row includes `id`, `type`, `state`, `reason`, `recommendation` and `blockedBy`. Bound accounts include `address`. Confirmed observations include `ledger`. Only present accounts include `balanceStroops`. No timestamps or raw error payloads are included.

| Evidence                                      | Advice              |
| --------------------------------------------- | ------------------- |
| Present                                       | keep                |
| Confirmed absent and prerequisites present    | recommend-provision |
| Confirmed absent and prerequisites unresolved | blocked-dependency  |
| Unknown or missing observation                | blocked-unknown     |
| Not inspected                                 | deferred            |

The ready set contains only present resources whose own prerequisites are ready. Each row names its unresolved direct prerequisites in `blockedBy`. A deferred resource keeps that recommendation even when blocked. Account steps have no prerequisites in version 1, so blocked-dependency is reserved for future observations of dependent resources.

## Controlled test example

In the mixed-state test the reader returns a matching admin account with zero stroops and a confirmed absent customer at ledger 20. Issuer is unbound. Admin gets keep, customer gets recommend-provision and issuer gets blocked-unknown. The logical shopusd asset is deferred with issuer listed as a blocker. The trustline is deferred with both the customer and the asset listed. These are synthetic observations.

A classic asset definition has no generic creation entry. An issuer observation cannot establish issuance. Trustlines require separate evidence and contracts require archive-aware interpretation. They all remain deferred. [Single-account provisioning](ACCOUNT_PROVISIONING.md) requires a separate invocation with fresh evidence and explicit authorization for any funding request.
