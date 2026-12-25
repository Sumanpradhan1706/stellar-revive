# Provision one Testnet account

**Owner verification passed on December 14, 2026.** The [redacted Testnet record](VERIFICATION.md#owner-verification-on-december-14-2026) shows one acknowledged request followed by confirmed presence. The repeat execution found the account present at ledger 6242438 and sent zero requests. The owner retained the local reservation. This run demonstrates the present-account skip path. Controlled tests cover competing processes and uncertain outcomes.

The command defaults to a read-only preview. Use only a disposable Testnet identity you control and are authorized to fund. Never fund addresses from documentation, tests or the SR-003A demonstration.

A classic public G address identifies a possible account. A [binding](RESOURCE_BINDINGS.md) associates it with a project name. Neither proves control or existence. Only a fresh matching ledger entry establishes presence. Friendbot provides test XLM and handles its own transaction, so StellarRevive needs only the public address. It never needs a seed, wallet file, signing permission or real funds.

## Procedure for a separately authorized demonstration

The completed demonstration used an externally managed identity. Windows Application Control blocked the Stellar CLI executable. The procedure below is a reference for a new demonstration, not a transcript or a request to repeat the completed run.

Run from the same trusted repository root every time. Review the code and use Node 24. Obtain an unfunded disposable **public** address separately through owner-approved tooling. The following commands create a new local public file. They stop if it already exists. Do not paste credentials.

```powershell
node node_modules/pnpm/bin/pnpm.cjs build
if ($LASTEXITCODE -ne 0) { throw 'Build failed' }
$address = Read-Host 'Disposable Testnet public G address only'
if ($address -cnotmatch '^G[A-Z2-7]{55}$') { throw 'Expected a public address' }
$blueprint = 'examples/payment-demo/revive.yaml'
$bindings = '.revive/owner-public.json'
[IO.Directory]::CreateDirectory((Join-Path $PWD '.revive')) | Out-Null
$document = @{ version = 1; project = 'stellar-payment-demo'; network = 'testnet'; accounts = @{ admin = $address } } | ConvertTo-Json -Compress
New-Item -Path $bindings -ItemType File -Value $document -ErrorAction Stop | Out-Null
git check-ignore -v -- $bindings
node apps/cli/dist/index.js doctor --network testnet
node apps/cli/dist/index.js provision-account $blueprint --bindings $bindings --account admin
node apps/cli/dist/index.js provision-account $blueprint --bindings $bindings --account admin --json
```

Check the project, network, logical name and exact public address. The CLI checks the SDK checksum. Stop unless doctor is healthy and the preview shows `preview-ready`, `absent`, a ledger and zero requests. Keep the files unchanged. The preview grants no permission and cannot be used as execution evidence.

**Only after independent owner approval**, run this command once in that session. It rechecks the live ledger and authorizes only admin for this invocation.

```powershell
node apps/cli/dist/index.js provision-account $blueprint --bindings $bindings --account admin --confirm-testnet-funding --json
$LASTEXITCODE
```

Verify with reads only. Expect `already-present`, zero new requests and a matching account with a decimal stroop balance. If presence is uncertain, follow the review procedure below.

```powershell
node apps/cli/dist/index.js provision-account $blueprint --bindings $bindings --account admin
node apps/cli/dist/index.js inspect $blueprint --bindings $bindings --json
```

## Decisions and exit codes

| Evidence or condition                                                 | Status                  | Requests | Exit |
| --------------------------------------------------------------------- | ----------------------- | -------- | ---- |
| Invalid arguments, unknown name, invalid files or unsupported network | Input error on stderr   | 0        | 1    |
| No binding                                                            | blocked-unbound         | 0        | 2    |
| Wrong passphrase                                                      | blocked-network         | 0        | 2    |
| Missing, failed or contradictory lookup                               | blocked-unknown         | 0        | 2    |
| Matching account, including after an old attempt                      | already-present         | 0        | 0    |
| Absent with existing, corrupt or inaccessible guard                   | blocked-pending-attempt | 0        | 2    |
| Absent and available in preview                                       | preview-ready           | 0        | 0    |
| Acknowledged response and later presence                              | present-after-attempt   | 1        | 0    |
| Uncertain response and later presence                                 | present-after-attempt   | 1        | 3    |
| Request attempted, presence unverified                                | funding-outcome-unknown | 1        | 3    |

Use the compiled CLI for clean JSON. Standard output contains one report when available. Diagnostics use stderr. A request count measures client attempts. No claim is made that the service received a request or caused a ledger change. A later presence confirms only the account. If the response was uncertain, exit 3 still requires operator review even when the account is present. No transaction identifier is attributed. Never infer a balance from a faucet response.

## Network bounds

Each [inspection](RESOURCE_INSPECTION.md) rechecks the Testnet passphrase and queries one account key. Only a matching JSON-RPC response with an explicit empty entries array and valid latest ledger establishes absence. Omitted or null entries block funding. HTTPS authenticates the endpoint. A single RPC server can lag or give incorrect information.

The adapter sends one [GET with the addr query parameter](https://developers.stellar.org/docs/build/guides/transactions/create-account) to `https://friendbot.stellar.org/`. It follows no redirects. Each RPC or funding request has an 8-second timeout. Limits are 512 KiB per RPC response and 64 KiB for Friendbot. A plausible hash is only an acknowledgement. HTTP 429 means rate limiting. Stop and respect service limits. There are no write retries, including after errors, malformed replies and timeouts.

After any response or interruption that leaves the process running, up to three read-only inspections run, first immediately and then one second apart. Presence must come from a ledger newer than the last absence. Identity mismatch stops polling. The provisioning deadline is 80 seconds from the first inspection, with up to five seconds per local state operation. This excludes input loading and process startup. OS stalls can delay shutdown. A delayed request may still complete even after an absent read.

## Reservations and recovery

The trusted local working directory determines the gitignored path `.revive/testnet-<G-address>.json`. A preview can read it but never creates it. Execution opens the file exclusively, writes and syncs version 1, network, address, project, logical ID, UTC creation time and status `reserved`, then closes it. Execution rechecks network and account state after reserving. The report includes this observation as `recheck`. Funding requires another confirmed absence at the same or a newer ledger, followed by verification of the original directory, file identity and exact record contents. A failed recheck leaves the reservation in place even when zero requests were sent. This immutable marker means a request **may** have been sent. It remains even after verification. A crash before sending can therefore block an unused address. A competing process can see an incomplete file and block as corrupt. Records over 1 KiB are invalid.

1. Stop further executions. Preserve the directory and the report. Check for another running process. Review the public record and compare its address and timestamp with your command history.
2. Run the read-only commands above. If present, skip funding. If absent or unknown, do not resubmit. Check Testnet service health, ledger history and reset announcements with the owner.
3. For corruption, missing state, permission failures or a possible reset, stop and seek explicit owner review. Retain the original evidence. There is no automatic expiry, clearing or force option. Never switch directories or rename files to bypass a reservation.

The guard coordinates cooperative processes using the same local directory and filesystem with exclusive creation. It cannot coordinate machines, separate directories, external tools or malicious local changes. File sync cannot guarantee survival of hardware failure. Existence can change between read and request. This is neither distributed locking nor exactly-once delivery. Testnet resets can erase accounts while records remain. [Public checkpoints](ENVIRONMENT_RECOVERY.md) support advisory review only. Full checkpoints and reset handling remain deferred.

[Stellar's network guidance](https://developers.stellar.org/docs/networks) recommends conserving rate-limited Friendbot requests. Additional Testnet accounts have a separate [CreateAccount workflow](ACCOUNT_CREATION.md) with independent authorization and attempt records.
