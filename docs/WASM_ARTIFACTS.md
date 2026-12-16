# WASM artifact inspection

The payment-demo blueprint resolves `./contracts/payment.wasm` to `examples/payment-demo/contracts/payment.wasm`. The [contract build](SOROBAN_CONTRACTS.md) copies the release file there. Git excludes WASM. Validation and planning require no binary.

```sh
node apps/cli/dist/index.js inspect-artifact examples/payment-demo/revive.yaml --contract payment --json
```

Omit `--json` for a summary. This offline command loads a declared name from the validated plan. It never downloads dependencies, starts a compiler, contacts RPC, instantiates a module or executes its exports. Exit 1 covers input, file and format errors. Exit 0 reports a structurally valid WebAssembly module, including generic modules. Check the nested Soroban result separately.

Core reads a regular single-link file of 1 to 262144 bytes, relative to the canonical blueprint directory. It restricts names to the [portable path grammar](BLUEPRINT_REFERENCE.md), checks directories and real paths, rejects detected redirections and checks file and descriptor identities, size, change and modification times. One extra byte detects growth. Unix opens use no-follow and nonblocking flags when supported. Some filesystems expose incomplete metadata. Node cannot exclude every Windows reparse tag or prevent hostile replacement between path checks. Use a trusted local directory without competing writers. Keep the selected blueprint stable. A report is a snapshot of the bytes read.

SHA-256 covers the exact validated bytes. The report includes normalized path, logical name, length, hash, validation result, specification section presence and declared environment protocol and prerelease. Native WebAssembly validation precedes a bounded section walk. A single 12-byte interface version entry in contractenvmetav0 and a nonempty contractspecv0 give only metadata evidence. Missing sections give `missing-metadata`. Other interfaces give `unsupported-interface` when both sections exist. Duplicate or malformed environment sections fail. The offline reader does not decode the full ABI, verify host imports, establish build origin or guarantee ledger acceptance. The pinned CI job separately parses the actual interface with Stellar CLI and checks required exports. Never use a hash alone as authorization to deploy.
