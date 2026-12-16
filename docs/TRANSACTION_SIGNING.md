# External Testnet signing

Each artifact contains one classic operation. CreateAccount remains the default. For [ChangeTrust](TRUSTLINE_CREATION.md), select `--operation change-trust --source customer --asset shopusd --limit 100.25` in place of the account creation selectors. Preparation reads Testnet and writes a local unsigned file. Verification runs offline. Neither command sends a transaction or contacts Friendbot.

## ChangeTrust artifact v2

The holder signs. A v2 artifact records Testnet, project, holder, logical asset and issuer, both addresses, exact code and representation, positive limit in ten-millionths, maximum fee, lifetime and bounds. Evidence includes the source sequence before increment, holder policy, issuer flags, header hash and observed absence. The next sequence is fixed by the observed sequence plus one. The original digest covers every byte. The Testnet signature covers the transaction, including the line and limit, and cannot authenticate off-chain metadata. The issuer may require separate authorization before the line can receive assets.

The verifier rebuilds the expected artifact, requires canonical bytes and an exact transaction body, and checks one master signature against the Testnet hash. Both operations use a v1 Stellar envelope. Artifact and journal versions are independent. No live ChangeTrust signer interoperability has been demonstrated.

## Prepare and review CreateAccount

Build with `node node_modules/pnpm/bin/pnpm.cjs build`. These commands illustrate the interface for a trusted Git checkout with existing disposable public bindings. To reproduce the controlled demonstration without any network access or signer, use [the verification test](VERIFICATION.md).

```sh
node apps/cli/dist/index.js prepare-transaction examples/minimal/revive.yaml --bindings .revive/bindings.json --source admin --destination developer --starting-balance 1.2500001 --max-fee-stroops 200 --valid-for-seconds 120 --out .stellar-transactions/demo.prepared.json --json
```

The blueprint and version 1 bindings must agree on project and Testnet. Both accounts must be declared and mapped to distinct checksum-valid classic public addresses. Keep bindings local. Never supply a seed.

The version 1 intent records both names and addresses, project, network, operation, starting stroops, fee ceiling and lifetime. A stroop is one ten-millionth of an XLM. The example transfers 12500001 stroops if later executed. Decimal strings must have at most seven fractional digits. The disposable development policy limits exposure to 1 through 100 test XLM and a single-operation fee bid of 100 through 10000 stroops. The bid must cover the ledger base fee. The actual charge can vary.

Preparation requires a matching Testnet passphrase and account entry, then checks the same ledger's header hash, sequence, protocol and close time. The header must be at most 30 seconds old and cannot be in the future. [getLedgerEntries](https://developers.stellar.org/docs/data/apis/rpc/api-reference/methods/getLedgerEntries) reports the latest ledger seen by that request. [getLatestLedger](https://developers.stellar.org/docs/data/apis/rpc/api-reference/methods/getLatestLedger) samples the head separately. They can match during one ledger interval. Neither pins the other request. A ledger change between reads blocks preparation. The account’s sequence-change ledger cannot exceed its last modification ledger. The owner subsequently verified live Testnet preparation. Each read has an eight-second limit and the combined deadline is 24 seconds. Only a master key satisfying low and medium thresholds is supported. Additional signers, subentries, sponsorship and nonzero liabilities block preparation. Each simple account needs twice the ledger base reserve. The source must retain that amount after covering the starting balance and full fee bid.

The transaction uses exactly the observed source sequence plus one. Decimal strings and integer arithmetic preserve all digits. A competing transaction can consume this sequence. Finite Unix time bounds start at preparation and last 30 through 300 seconds to limit the authorization window. Verification rejects at or after the upper bound. Keep the clock accurate. Destination availability, future fees and acceptance remain unproven.

## External signing and offline verification

1. Save the reported `digest` independently from the file. It is SHA-256 of the exact preparation bytes, including the final newline. The file contains the intent, evidence, bounds, unsigned base64 [XDR](https://developers.stellar.org/docs/learn/fundamentals/data-format/xdr) and expected transaction hash. XDR is Stellar's binary representation. The Testnet transaction hash binds the network and body. Logical names and evidence are protected separately by the retained digest.
2. In an owner-controlled tool that supports signing without broadcasting, decode `unsignedXdr` and independently review the network, addresses, amount, fee, sequence, bounds, operation count and hash. Stop on any discrepancy. StellarRevive does not choose a wallet or hold a signing key.
3. If independently authorized, return only the signed v1 envelope as canonical single-line base64 with an optional final LF or CRLF. Keep it private. The following example assumes the original digest is available in the shell variable `DIGEST`.

```sh
node apps/cli/dist/index.js verify-transaction .stellar-transactions/demo.prepared.json --signed .stellar-transactions/demo.signed.xdr --digest "$DIGEST" --json
```

Both paths must use forward slashes under `.stellar-transactions/` in the working directory. Choose a lowercase letter followed by up to 47 lowercase letters, digits, underscores or hyphens before the required suffix. Avoid reserved device names. Git must confirm the paths are ignored. Use regular, single-link files in a trusted directory. Preparation writes and syncs a unique temporary file before linking it exclusively to the final name. The filesystem must support hard links and stable file identities. Limits are 16 KiB for preparation and 4 KiB for signed input.

Verification checks the original digest, strict canonical artifact, reconstructed body and hash, then exactly one Ed25519 signature for the expected key. The [master weight](https://developers.stellar.org/docs/learn/fundamentals/transactions/signatures-multisig) must be positive and cover the transaction and [CreateAccount medium threshold](https://developers.stellar.org/docs/learn/fundamentals/transactions/list-of-operations). A hint alone is insufficient. Fee bumps and any body change fail. The digest is trustworthy only when retained separately. This check cannot authenticate an attacker-supplied replacement file and matching replacement digest.

Omit `--json` for human output. Exit 0 means prepared or signed-verified, with `submitted` false. Invalid input or missing evidence returns nonzero. See [lifecycle boundaries](TRANSACTION_LIFECYCLE.md) and Stellar's [transactions overview](https://developers.stellar.org/docs/learn/fundamentals/transactions/operations-and-transactions).

## Sign-only compatibility for SR-004B

An owner-approved tool must support classic Testnet v1 XDR, the original source master key and an unchanged transaction body. It must return one signed envelope without submitting it. Verify that exact capability independently before using a disposable identity. Do not import a seed into StellarRevive or share signed output in logs.

[Stellar's Lab and Freighter example](https://developers.stellar.org/docs/build/guides/freighter/sign-soroban-xdrs) demonstrates returning signed Soroban XDR to Lab. It does not establish compatibility with this classic CreateAccount workflow or the owner's identity. No wallet was installed or tested. Stop if the tool can only sign and broadcast together. Use offline verification before the separate [submission preview](ACCOUNT_CREATION.md).

The [Freighter API implementation](https://github.com/stellar/freighter/blob/master/@stellar/freighter-api/src/signTransaction.ts) accepts transaction XDR with a network passphrase and requested address, and returns signed XDR and a signer address. That interface supports a Testnet sign-only integration in principle. For any new signing tool the owner must independently confirm that the selected tool controls the existing source, accepts the requested classic operation in XDR, preserves every body byte, returns exactly one valid master signature and never broadcasts automatically. The owner demonstrated sign-only transfer through Stellar Lab and independent verification in SR-004B. Freighter compatibility remains unverified.
