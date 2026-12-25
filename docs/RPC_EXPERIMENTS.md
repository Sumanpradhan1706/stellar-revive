# R4 experiment register

Each column applies separately to protocols 27 and 30. The table records the original pre-run plan. UNVERIFIED marked cases awaiting Linux at that time. BLOCKED means a missing prerequisite or authorization. UNSUPPORTED means no applicable operation or supported simulation parameter. CONTROLLED refers to local synthetic checks. GENUINE HOST VERIFIED refers exclusively to [R3 artifact 17686498465](https://github.com/Sumanpradhan1706/stellar-revive/actions/runs/51390995102/artifacts/17686498465), with synthetic ledgers and genuine host execution. See the subsequent results below for the current evidence.

| Case                       | Upload P27 and P30 | Create P27 and P30 | Evidence or dependency                                        |
| -------------------------- | ------------------ | ------------------ | ------------------------------------------------------------- |
| 1 Default recording        | UNVERIFIED         | BLOCKED            | Omit mode, empty auth                                         |
| 2 Explicit recording       | UNVERIFIED         | BLOCKED            | record                                                        |
| 3 Explicit enforcement     | UNVERIFIED         | BLOCKED            | enforce even with zero entries                                |
| 4 Final repeat             | UNVERIFIED         | BLOCKED            | One repeat, abort on drift                                    |
| 5 Rebuild                  | UNVERIFIED         | BLOCKED            | Independent body and operation                                |
| 6 Subsequent ledger        | UNVERIFIED         | BLOCKED            | Require unchanged keys and configuration                      |
| 7 Default adjustments      | UNVERIFIED         | BLOCKED            | Compare default and explicit modes                            |
| 8 Supported configuration  | UNVERIFIED         | BLOCKED            | 200,000 instruction leeway, isolated comparison               |
| 9 Repricing                | UNSUPPORTED        | UNSUPPORTED        | No per-request price setter. R3 GENUINE HOST VERIFIED         |
| 10 Empty upload auth       | UNVERIFIED         | UNSUPPORTED        | Inspect omitted and empty arrays separately                   |
| 11 Surplus upload auth     | UNVERIFIED         | UNSUPPORTED        | Reject in policy even if simulator accepts                    |
| 12 Duplicate creation auth | UNSUPPORTED        | BLOCKED            | CONTROLLED policy rejection, GENUINE HOST VERIFIED tolerance  |
| 13 Missing required auth   | UNSUPPORTED        | BLOCKED            | CONTROLLED rejection, upload needs none                       |
| 14 Truncated constructor   | UNSUPPORTED        | BLOCKED            | R3 GENUINE HOST VERIFIED                                      |
| 15 Altered constructor     | UNSUPPORTED        | BLOCKED            | R3 GENUINE HOST VERIFIED                                      |
| 16 Existing code           | BLOCKED            | BLOCKED            | GENUINE HOST VERIFIED on R3. Requires code and TTL            |
| 17 Missing code            | UNVERIFIED         | UNVERIFIED         | Normal upload precondition and negative creation probe only   |
| 18 Expiring code           | BLOCKED            | BLOCKED            | R3 GENUINE HOST VERIFIED last-live creation                   |
| 19 Occupied address        | UNSUPPORTED        | BLOCKED            | CONTROLLED ledger rejection                                   |
| 20 Restoration             | CONTROLLED         | BLOCKED            | Reject suggestion. Authentic archive requires state and aging |
| 21 Fee ceiling             | CONTROLLED         | CONTROLLED         | Synthetic policy overrun, no network policy change            |
| 22 Resource ceiling        | CONTROLLED         | CONTROLLED         | Synthetic overrun and footprint checks                        |
| 23 Invalid sequence        | UNVERIFIED         | BLOCKED            | Unsigned sequence 2 while root remains at 0                   |
| 24 Insufficient balance    | CONTROLLED         | CONTROLLED         | Genesis root has the full supply. No redistribution           |
| 25 Malformed evidence      | CONTROLLED         | CONTROLLED         | Strict JSON, XDR, identity and size checks                    |

The independent status fields distinguish setup, identity, simulation, experimental stability, production comparison, actual application and acceptance. A protocol that fails does not cancel its sibling. A negative control records what the simulator did without treating it as evidence of admission. A price change is different from added instruction headroom. No successful upload simulation creates code.

R1 requires independent account eligibility, absence of both keys and a matching typed failed host diagnostic for row 17. Rows 11 and 23 retain validated estimates separately from policy. Unrelated failures never count as a negative-control pass. Missing diagnostics, contradictory results or unverified teardown prevent a complete result. R1 failed during infrastructure acquisition before any simulation completed.

## Subsequent private RPC evidence

[R4A/B-R2](https://github.com/Sumanpradhan1706/stellar-revive/actions/runs/51604328558) completed ten unsigned simulations per protocol. On both 27 and 30, default and explicit recording agreed. Enforcement added 542 instructions and raised resource fees by 6 and 5 stroops respectively. Repeat, independent rebuild and the next ledger reproduced the enforced estimate exactly. The leeway probe increased estimates. Upload needed no authorization. Surplus authorization and sequence 2 produced estimates that local policy rejected. Missing code produced the expected negative creation diagnostic. These observations cover the upload probes and controls in rows 1–8, 10, 11, 17 and 23. No code was installed. Positive RPC creation remains unverified and R4C-2 application remains deferred.
