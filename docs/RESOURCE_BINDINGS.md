# Public bindings, version 1

A blueprint name such as `admin` is local to a project. A binding tells inspection which existing public identity to look up. It proves neither ownership nor existence.

Start with [the empty payment example](../examples/payment-demo/bindings.json).

```json
{
  "version": 1,
  "project": "stellar-payment-demo",
  "network": "testnet",
  "accounts": {}
}
```

To inspect a known Testnet identity, copy this document locally and add a property inside `accounts`. Use the declared logical name as the key and its existing classic public G address as the string value. Use only public identifiers you intend to share with the Testnet RPC service. Never include wallet credentials. The service receives account keys and eligible trustline keys containing the holder, code and issuer. The project name and blueprint stay local.

Use a regular UTF-8 JSON file up to 16 KiB. This accommodates all 100 allowed account mappings in compact form with 63-character names. All four fields are required. Project and network must match the plan. Only Testnet is supported. Empty and partial maps are valid. An unmapped account remains unknown.

The parser checks JSON grammar and scans the original object tokens for duplicate decoded keys, including escaped spellings. Unknown fields, undeclared names and repeated addresses fail before any request. The Stellar adapter checks canonical G address syntax and the SDK checksum. Seeds, contracts and muxed addresses are invalid account mappings. No identity is created or persisted.

For `inspect` and [environment observations](ENVIRONMENT_RECOVERY.md), an optional [contracts map](CONTRACT_INSPECTION.md) binds declared logical contract names to public contract C addresses. The service receives the bound instance keys and corresponding executable hashes. The same size limit covers the whole document. Omit this map entirely for provisioning and transaction commands, which retain account-only validation.
