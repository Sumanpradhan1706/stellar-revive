# Version 1 blueprints

Start with [two accounts](../examples/minimal/revive.yaml) or the [payment demo](../examples/payment-demo/revive.yaml). Both commands use the same validation, including references and cycles.

```sh
pnpm revive validate examples/payment-demo/revive.yaml
pnpm revive plan examples/payment-demo/revive.yaml
```

Supply one YAML document up to 64 KiB with integer `version: 1`, a project name, `network: testnet` and 1–100 accounts. Mainnet and all other networks are rejected. Omitted assets, trustlines, contracts and contract dependency lists become empty arrays. Each resource collection allows at most 100 entries.

| Collection | Required fields      | ID                         | Prerequisites                                |
| ---------- | -------------------- | -------------------------- | -------------------------------------------- |
| accounts   | name                 | account:admin              | None                                         |
| assets     | name, code, issuer   | asset:shopusd              | Issuer account                               |
| trustlines | account, asset       | trustline:customer:shopusd | Holder account and asset                     |
| contracts  | name, wasm, deployer | contract:payment           | Deployer account plus optional dependsOn IDs |

Names use 1–63 lowercase ASCII letters, digits and single internal hyphens, starting with a letter. Project names use the same rule. Names are unique within each type. Ordinary references use names. Only explicit contract dependencies use full IDs. No extra fields, secrets, aliases, explicit tags or duplicate YAML keys are supported.

Classic asset codes are case-sensitive strings of 1–12 ASCII letters or digits. Quote numeric codes to keep them strings. Code plus issuer identifies an asset. Each pair may appear once. Each account/asset trustline may appear once and the issuer cannot establish a trustline to its own asset. The issuer reference represents a declared account, with no actual public key resolution. The asset rule follows the [Stellar SDK Asset implementation](https://github.com/stellar/js-stellar-sdk/blob/master/src/base/asset.ts).

## Contract example

```yaml
version: 1
project: registry-demo
network: testnet
accounts: [{ name: admin }]
contracts:
  - name: payment
    deployer: admin
    wasm: ./contracts/payment.wasm
    dependsOn: [contract:registry]
  - name: registry
    deployer: admin
    wasm: contracts/registry.wasm
```

Registry comes first even though payment is listed first. A contract may name up to 16 explicit prerequisites of any supported type. References must exist. Self-references, cycles and repeated dependencies (including the implicit deployer) fail validation.

## Portable artifacts

Use a blueprint-relative path up to 240 characters ending in lowercase `.wasm`. A single optional leading `./` is removed. Separate segments with forward slashes. Within each segment, use groups of ASCII letters, digits, underscores or hyphens separated by single dots. Avoid Windows device names, seed-like strings, spaces, colons, backslashes, empty segments, dot segments and URI escapes. This excludes drives, UNC paths, absolute paths, traversal and URLs.

Only the text is checked. A future executor would need to verify existence, symlinks, filesystem containment and artifact contents before use. Never put credentials in a blueprint.
