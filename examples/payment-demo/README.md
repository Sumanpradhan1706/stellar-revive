# Payment demo

From the repository root run `pnpm revive plan examples/payment-demo/revive.yaml`. The six steps describe desired Testnet resources.

- The admin, customer and issuer accounts are independent.
- The issuer identifies SHOPUSD. Resolving this logical asset does not issue it.
- The customer's trustline needs both the customer and shopusd.
- The payment contract needs admin as deployer. It has no declared dependency on the trustline.

The path `./contracts/payment.wasm` is relative to this blueprint. Follow the [contract build guide](../../docs/SOROBAN_CONTRACTS.md) to generate the ignored WASM from the payment-record source. Planning never checks the file, contacts Stellar or submits transactions.
